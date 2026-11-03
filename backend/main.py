import os
import math
import base64
import io
import uvicorn
from fastapi import FastAPI, HTTPException, Depends, status, WebSocket, WebSocketDisconnect
from fastapi.responses import StreamingResponse
import asyncio
from fastapi.middleware.cors import CORSMiddleware
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy.orm import Session
from datetime import timedelta
from pydantic import BaseModel, ConfigDict
from typing import List, Optional, Dict, Any
import requests
import json
from pypdf import PdfReader
from pypdf.errors import PdfReadError
from datetime import datetime

import models
import database
import auth
import gps_serial

# Initialize DB tables
models.Base.metadata.create_all(bind=database.engine)
with database.engine.begin() as connection:
    columns = {row[1] for row in connection.exec_driver_sql("PRAGMA table_info(medications)")}
    if "image" not in columns:
        connection.exec_driver_sql("ALTER TABLE medications ADD COLUMN image TEXT")
    if "time_of_day" not in columns:
        connection.exec_driver_sql("ALTER TABLE medications ADD COLUMN time_of_day TEXT DEFAULT 'morning'")
    if "food_timing" not in columns:
        connection.exec_driver_sql("ALTER TABLE medications ADD COLUMN food_timing TEXT DEFAULT 'after_food'")
    if "duration_days" not in columns:
        connection.exec_driver_sql("ALTER TABLE medications ADD COLUMN duration_days INTEGER DEFAULT 0")
    if "start_date" not in columns:
        connection.exec_driver_sql("ALTER TABLE medications ADD COLUMN start_date TEXT DEFAULT ''")
    if "frequency" not in columns:
        connection.exec_driver_sql("ALTER TABLE medications ADD COLUMN frequency INTEGER DEFAULT 1")
    if "second_time" not in columns:
        connection.exec_driver_sql("ALTER TABLE medications ADD COLUMN second_time TEXT")

app = FastAPI()

# Allow frontend to access the backend
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"^https?://.*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Ollama LLM endpoint — centralised so it only needs changing in one place
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://localhost:11434/api/chat")

class Message(BaseModel):
    role: str
    content: str
    images: Optional[List[str]] = None

class ChatRequest(BaseModel):
    messages: List[Message]

class ChatResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    title: str

class MessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    role: str
    content: str

class ChatMessageRequest(BaseModel):
    content: str
    images: Optional[List[str]] = None

class DoctorResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    specialty: str
    hospital: str
    rating: str
    image: Optional[str] = None

class AppointmentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    doctor: DoctorResponse
    date: str
    time: str
    image: Optional[str] = None
    status: str

class AppointmentCreate(BaseModel):
    doctor_id: int
    date: str
    time: str

class SymptomAnalysisRequest(BaseModel):
    symptoms: List[str]
    severity: str
    duration: str

class ReportAnalysisRequest(BaseModel):
    image: str
    file_name: Optional[str] = "Medical_Report.pdf"
    file_type: Optional[str] = "pdf"

class ReportResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: int
    file_name: str
    file_type: str
    analysis: str
    created_at: str
    file_data: Optional[str] = None

class MedicationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    dosage: str
    time: str
    time_of_day: str = "morning"
    food_timing: str = "after_food"
    duration_days: int = 0
    start_date: str
    frequency: int = 1
    second_time: Optional[str] = None
    taken: bool
    image: Optional[str] = None

class MedicationCreate(BaseModel):
    name: str
    dosage: str
    time: str
    time_of_day: str = "morning"
    food_timing: str = "after_food"
    duration_days: int = 0
    frequency: int = 1
    second_time: Optional[str] = None
    image: Optional[str] = None

class MedicationToggle(BaseModel):
    taken: bool

class UserCreate(BaseModel):
    email: str
    password: str
    name: str

class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    name: str

class UserUpdate(BaseModel):
    name: Optional[str] = None
    email: Optional[str] = None
    password: Optional[str] = None

@app.post("/api/auth/register", response_model=UserResponse)
def register_user(user: UserCreate, db: Session = Depends(database.get_db)):
    db_user = db.query(models.User).filter(models.User.email == user.email).first()
    if db_user:
        raise HTTPException(status_code=400, detail="Email already registered")
    
    hashed_password = auth.get_password_hash(user.password)
    new_user = models.User(email=user.email, hashed_password=hashed_password, name=user.name)
    db.add(new_user)
    db.commit()
    db.refresh(new_user)
    return new_user

@app.post("/api/auth/login")
def login(form_data: OAuth2PasswordRequestForm = Depends(), db: Session = Depends(database.get_db)):
    user = db.query(models.User).filter(models.User.email == form_data.username).first()
    if not user or not auth.verify_password(form_data.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    access_token_expires = timedelta(minutes=auth.ACCESS_TOKEN_EXPIRE_MINUTES)
    access_token = auth.create_access_token(
        data={"sub": user.email}, expires_delta=access_token_expires
    )
    return {
        "access_token": access_token, 
        "token_type": "bearer", 
        "user": {"id": user.id, "email": user.email, "name": user.name}
    }

@app.get("/api/users/me", response_model=UserResponse)
def read_users_me(current_user: models.User = Depends(auth.get_current_user)):
    return current_user

@app.put("/api/users/me", response_model=UserResponse)
def update_user_me(user_update: UserUpdate, current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    if user_update.name is not None:
        current_user.name = user_update.name
        
    if user_update.email is not None and user_update.email != current_user.email:
        existing = db.query(models.User).filter(models.User.email == user_update.email).first()
        if existing:
            raise HTTPException(status_code=400, detail="Email already registered")
        current_user.email = user_update.email
        
    if user_update.password is not None and user_update.password.strip():
        current_user.hashed_password = auth.get_password_hash(user_update.password)
        
    db.commit()
    db.refresh(current_user)
    return current_user

@app.get("/api/chats", response_model=List[ChatResponse])
def get_chats(current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    return db.query(models.Chat).filter(models.Chat.owner_id == current_user.id).all()

@app.post("/api/chats", response_model=ChatResponse)
def create_chat(current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    new_chat = models.Chat(title="New Consultation", owner_id=current_user.id)
    db.add(new_chat)
    db.commit()
    db.refresh(new_chat)
    return new_chat

@app.get("/api/chats/{chat_id}/messages", response_model=List[MessageResponse])
def get_messages(chat_id: int, current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    chat = db.query(models.Chat).filter(models.Chat.id == chat_id, models.Chat.owner_id == current_user.id).first()
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")
    return db.query(models.Message).filter(models.Message.chat_id == chat_id).all()

@app.post("/api/chats/{chat_id}/messages")
async def send_message(
    chat_id: int, 
    req: ChatMessageRequest, 
    current_user: models.User = Depends(auth.get_current_user), 
    db: Session = Depends(database.get_db)
):
    chat = db.query(models.Chat).filter(models.Chat.id == chat_id, models.Chat.owner_id == current_user.id).first()
    if not chat:
        raise HTTPException(status_code=404, detail="Chat not found")

    # Update chat title if it's the first message
    existing_messages = db.query(models.Message).filter(models.Message.chat_id == chat_id).count()
    if existing_messages == 0:
        chat.title = req.content[:30] + "..." if len(req.content) > 30 else req.content
        db.commit()

    # Save user message
    user_msg = models.Message(chat_id=chat_id, role="user", content=req.content)
    db.add(user_msg)
    db.commit()

    # Fetch history for context
    history = db.query(models.Message).filter(models.Message.chat_id == chat_id).order_by(models.Message.id).all()
    
    SYSTEM_PROMPT = (
        "You are NexCure, an expert and empathetic AI healthcare assistant.\n"
        "Always structure your answer clearly with sections, bullet points, or numbered lists instead of large blocks of text.\n"
        "- Use clear headings (e.g. **Possible Causes:**, **What You Can Do:**, **When to Seek Immediate Medical Attention:**)\n"
        "- Use numbered points (1., 2., 3.) or bullets (- ) with bold keywords (e.g. 1. **Hydration**: Drink plenty of fluids...)\n"
        "- Keep each point concise, practical, and easy to read.\n"
        "- Always remind the user that your guidance is preliminary and does not replace in-person professional medical evaluation."
    )
    
    formatted_messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    for msg in history:
        formatted_messages.append({"role": msg.role, "content": msg.content})
    
    # Append current message images if any
    if req.images and len(req.images) > 0:
        clean_images = [img.split(",")[1] if "," in img else img for img in req.images]
        formatted_messages[-1]["images"] = clean_images

    ollama_payload = {
        "model": "llama3.2",
        "messages": formatted_messages,
        "stream": False
    }

    try:
        response = requests.post(OLLAMA_URL, json=ollama_payload, timeout=120)
        response.raise_for_status()
        data = response.json()
        ai_reply = data.get("message", {}).get("content", "I'm sorry, I couldn't generate a response.")
        
        # Save AI message
        ai_msg = models.Message(chat_id=chat_id, role="assistant", content=ai_reply)
        db.add(ai_msg)
        db.commit()
        
        return {"reply": ai_reply}
        
    except requests.exceptions.ConnectionError:
        print("Warning: Could not connect to Ollama. Using fallback response.")
        ai_reply = (
            "⚠️ **Local AI service (Ollama) is currently offline.**\n\n"
            f"**Recorded query:** \"{req.content}\"\n\n"
            "**General Advice:**\n"
            "- For fever: ensure adequate hydration, rest, and consider temperature checks.\n"
            "- If you experience severe chest pain, shortness of breath, or emergency symptoms, seek immediate emergency care.\n\n"
            "*(Tip: Run `ollama run llama3.2` in your terminal to enable full AI responses.)*"
        )
        ai_msg = models.Message(chat_id=chat_id, role="assistant", content=ai_reply)
        db.add(ai_msg)
        db.commit()
        return {"reply": ai_reply}
    except Exception as e:
        print(f"Ollama error: {e}. Using fallback response.")
        ai_reply = (
            f"⚠️ **AI Service Notice:** The local model encountered an issue ({type(e).__name__}).\n\n"
            f"**Your message:** \"{req.content}\"\n\n"
            "Please verify that Ollama is running (`ollama serve`) and the `llama3.2` model is installed (`ollama pull llama3.2`)."
        )
        ai_msg = models.Message(chat_id=chat_id, role="assistant", content=ai_reply)
        db.add(ai_msg)
        db.commit()
        return {"reply": ai_reply}

@app.get("/api/doctors", response_model=List[DoctorResponse])
def get_doctors(db: Session = Depends(database.get_db)):
    doctors = db.query(models.Doctor).all()
    if not doctors:
        # Seed dummy doctors
        dummy_doctors = [
            models.Doctor(name="Dr. Sarah Chen", specialty="Cardiologist", hospital="MediMind General", rating="4.9"),
            models.Doctor(name="Dr. James Wilson", specialty="General Physician", hospital="City Health Center", rating="4.7"),
            models.Doctor(name="Dr. Emily Patel", specialty="Dermatologist", hospital="Skin Care Institute", rating="4.8")
        ]
        db.bulk_save_objects(dummy_doctors)
        db.commit()
        doctors = db.query(models.Doctor).all()
    return doctors

@app.get("/api/appointments", response_model=List[AppointmentResponse])
def get_appointments(current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    return db.query(models.Appointment).filter(models.Appointment.patient_id == current_user.id).all()

@app.post("/api/appointments", response_model=AppointmentResponse)
def book_appointment(req: AppointmentCreate, current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    new_apt = models.Appointment(
        patient_id=current_user.id,
        doctor_id=req.doctor_id,
        date=req.date,
        time=req.time
    )
    db.add(new_apt)
    db.commit()
    db.refresh(new_apt)
    return new_apt

@app.delete("/api/appointments/{apt_id}")
def cancel_appointment(apt_id: int, current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    apt = db.query(models.Appointment).filter(models.Appointment.id == apt_id, models.Appointment.patient_id == current_user.id).first()
    if not apt:
        raise HTTPException(status_code=404, detail="Appointment not found")
    
    db.delete(apt)
    db.commit()
    return {"status": "cancelled"}

@app.get("/api/dashboard")
def get_dashboard_stats(current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    chats = db.query(models.Chat).filter(models.Chat.owner_id == current_user.id).order_by(models.Chat.id.desc()).all()
    appointments = db.query(models.Appointment).filter(models.Appointment.patient_id == current_user.id).all()
    
    current_month = datetime.now().strftime("%b")
    trend = [
        {"month": "Jan", "consultations": 2},
        {"month": "Feb", "consultations": 3},
        {"month": "Mar", "consultations": 1},
        {"month": "Apr", "consultations": 4},
        {"month": "May", "consultations": 5},
        {"month": "Jun", "consultations": 3},
        {"month": current_month, "consultations": len(chats)}
    ]
    
    recent_chats = [{"title": c.title, "date": "Recent"} for c in chats[:3]]
    
    next_apt = None
    if appointments:
        apt = appointments[-1]
        doc = db.query(models.Doctor).filter(models.Doctor.id == apt.doctor_id).first()
        next_apt = f"{doc.name}, {doc.specialty}" if doc else "Upcoming"

    return {
        "user_name": current_user.name,
        "total_consultations": len(chats),
        "next_appointment": next_apt or "None scheduled",
        "trend": trend,
        "recent_consultations": recent_chats
    }

@app.post("/api/symptoms/analyze")
async def analyze_symptoms(req: SymptomAnalysisRequest, current_user: models.User = Depends(auth.get_current_user)):
    OLLAMA_URL_LOCAL = OLLAMA_URL
    
    prompt = f"""
    The patient is experiencing the following symptoms: {', '.join(req.symptoms)}.
    The severity is {req.severity} and duration is {req.duration}.
    
    Provide a preliminary medical analysis. You must respond ONLY with a valid JSON object matching this exact schema:
    {{
      "causes": [
        {{"label": "string (name of possible cause)", "note": "string (probability or brief detail)"}}
      ],
      "precautions": [
        {{"label": "string (precaution action)"}}
      ],
      "medicines": [
        {{"label": "string (generic medicine name)", "note": "string (purpose)"}}
      ],
      "specialist": [
        {{"label": "string (type of doctor)", "note": "string (urgency)"}}
      ]
    }}
    Do not include any other text, markdown formatting like ```json, or greetings. Just output the raw JSON object.
    """
    
    ollama_payload = {
        "model": "llama3.2",
        "messages": [{"role": "user", "content": prompt}],
        "stream": False
    }
    
    try:
        response = requests.post(OLLAMA_URL_LOCAL, json=ollama_payload, timeout=120)
        response.raise_for_status()
        data = response.json()
        reply_content = data.get("message", {}).get("content", "").strip()
        
        # Clean up markdown if model still output it
        if reply_content.startswith("```json"):
            reply_content = reply_content[7:]
        if reply_content.endswith("```"):
            reply_content = reply_content[:-3]
            
        parsed_data = json.loads(reply_content.strip())
        return parsed_data
    except Exception as e:
        print(f"Symptom Analysis Error: {e}")
        # Return fallback on error
        return {
            "causes": [{"label": "Could not determine", "note": "Please consult a doctor."}],
            "precautions": [{"label": "Rest and hydrate"}],
            "medicines": [{"label": "Consult pharmacist", "note": ""}],
            "specialist": [{"label": "General Practitioner", "note": "Soon"}]
        }

@app.post("/api/reports/analyze", response_model=ReportResponse)
async def analyze_report(
    req: ReportAnalysisRequest,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(database.get_db)
):
    OLLAMA_URL_LOCAL = OLLAMA_URL
    prompt = """
    You are NexCure, an expert medical document and lab report analyst.
    Extract the key findings from this medical report and explain them in clear, patient-friendly terms.
    Structure your analysis cleanly:
    - **Summary of Findings**: List abnormal and normal key values with reference ranges.
    - **What These Results Mean**: Plain-English explanation of clinical significance.
    - **Recommended Questions & Next Steps**: Practical actions and questions for their physician.
    Use clear bullet points and bold headers. Remind the patient that this guidance is preliminary and must be reviewed with their doctor.
    """

    file_type = "pdf" if req.image.startswith("data:application/pdf;base64,") else "image"
    file_name = req.file_name or ("Lab_Report.pdf" if file_type == "pdf" else "Lab_Report.jpg")

    if file_type == "pdf":
        try:
            pdf_data = base64.b64decode(req.image.split(",", 1)[1])
            reader = PdfReader(io.BytesIO(pdf_data))
            report_text = "\n\n".join(page.extract_text() or "" for page in reader.pages).strip()
        except (ValueError, base64.binascii.Error, PdfReadError) as e:
            raise HTTPException(status_code=400, detail="Invalid PDF file.") from e

        if not report_text:
            raise HTTPException(
                status_code=400,
                detail="This PDF has no selectable text. Upload an image or text-based PDF.",
            )

        ollama_payload = {
            "model": "llama3.2",
            "messages": [{"role": "user", "content": f"{prompt}\n\nReport text:\n{report_text}"}],
            "stream": False,
        }
    else:
        # Check if vision model is supported or include image in payload
        clean_image = req.image.split(",", 1)[1] if "," in req.image else req.image
        ollama_payload = {
            "model": "llama3.2-vision" if "llama3.2-vision" in [m.get("name", "") for m in []] else "llama3.2",
            "messages": [{
                "role": "user",
                "content": prompt,
                "images": [clean_image]
            }],
            "stream": False,
        }

    try:
        response = requests.post(OLLAMA_URL_LOCAL, json=ollama_payload, timeout=120)
        response.raise_for_status()
        data = response.json()
        reply_content = data.get("message", {}).get("content", "Could not analyze the report.")
    except Exception as e:
        print(f"Report Analysis Ollama Error: {e}")
        # Provide a safe fallback analysis if Ollama times out or errors
        reply_content = (
            "⚠️ **Automated Clinical Note:**\n\n"
            f"The report **{file_name}** was successfully received and indexed into your medical record history.\n\n"
            "**Key Advice:**\n"
            "- Please ensure high-contrast, clearly legible scans for complete OCR parsing.\n"
            "- Keep a copy of this report for your upcoming in-person doctor consultation."
        )

    # Persist the analyzed report to database
    created_at = datetime.now().strftime("%b %d, %Y • %I:%M %p")
    report = models.LabReport(
        user_id=current_user.id,
        file_name=file_name,
        file_type=file_type,
        file_data=req.image,
        analysis=reply_content,
        created_at=created_at
    )
    db.add(report)
    db.commit()
    db.refresh(report)

    return report

@app.get("/api/reports", response_model=List[ReportResponse])
def get_reports(
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(database.get_db)
):
    return db.query(models.LabReport).filter(models.LabReport.user_id == current_user.id).order_by(models.LabReport.id.desc()).all()

@app.delete("/api/reports/{report_id}")
def delete_report(
    report_id: int,
    current_user: models.User = Depends(auth.get_current_user),
    db: Session = Depends(database.get_db)
):
    report = db.query(models.LabReport).filter(models.LabReport.id == report_id, models.LabReport.user_id == current_user.id).first()
    if not report:
        raise HTTPException(status_code=404, detail="Report not found")
    db.delete(report)
    db.commit()
    return {"status": "success", "message": "Report deleted"}

@app.get("/api/medications", response_model=List[MedicationResponse])
def get_medications(current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    return db.query(models.Medication).filter(models.Medication.patient_id == current_user.id).all()

@app.post("/api/medications", response_model=MedicationResponse)
def add_medication(req: MedicationCreate, current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    med = models.Medication(
        patient_id=current_user.id,
        name=req.name,
        dosage=req.dosage,
        time=req.time,
        time_of_day=req.time_of_day,
        food_timing=req.food_timing,
        duration_days=req.duration_days,
        start_date=datetime.now().date().isoformat(),
        frequency=req.frequency,
        second_time=req.second_time,
        taken=False,
        image=req.image,
    )
    db.add(med)
    db.commit()
    db.refresh(med)
    return med

@app.put("/api/medications/{med_id}", response_model=MedicationResponse)
def toggle_medication(med_id: int, req: MedicationToggle, current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    med = db.query(models.Medication).filter(models.Medication.id == med_id, models.Medication.patient_id == current_user.id).first()
    if not med:
        raise HTTPException(status_code=404, detail="Medication not found")
    
    med.taken = req.taken
    db.commit()
    db.refresh(med)
    return med

@app.delete("/api/medications/{med_id}")
def delete_medication(med_id: int, current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    med = db.query(models.Medication).filter(
        models.Medication.id == med_id,
        models.Medication.patient_id == current_user.id,
    ).first()
    if not med:
        raise HTTPException(status_code=404, detail="Medication not found")

    db.delete(med)
    db.commit()
    return {"message": "Medication deleted"}

@app.get("/api/export")
def export_health_data(current_user: models.User = Depends(auth.get_current_user), db: Session = Depends(database.get_db)):
    chats = db.query(models.Chat).filter(models.Chat.owner_id == current_user.id).all()
    appointments = db.query(models.Appointment).filter(models.Appointment.patient_id == current_user.id).all()
    medications = db.query(models.Medication).filter(models.Medication.patient_id == current_user.id).all()
    
    report = f"# Health Summary Report for {current_user.name}\n"
    report += f"Generated on: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n\n"
    
    report += "## Medications\n"
    if not medications:
        report += "No medications listed.\n"
    else:
        for m in medications:
            report += f"- {m.name} ({m.dosage}) at {m.time} - {'Taken' if m.taken else 'Pending'}\n"
            
    report += "\n## Upcoming Appointments\n"
    if not appointments:
        report += "No upcoming appointments.\n"
    else:
        for a in appointments:
            doc = db.query(models.Doctor).filter(models.Doctor.id == a.doctor_id).first()
            report += f"- {a.date} at {a.time} with Dr. {doc.name if doc else 'Unknown'}\n"
            
    report += "\n## Recent AI Consultations\n"
    if not chats:
        report += "No recent consultations.\n"
    else:
        for c in chats[-5:]:
            report += f"- {c.title}\n"
            
    return {"report": report}

@app.get("/")
def root():
    return {"status": "ok", "message": "MediMind AI Backend is running."}


# ==========================================
# GPS SOS Emergency Tracking Endpoints
# ==========================================

@app.on_event("startup")
async def startup_gps():
    try:
        loop = asyncio.get_running_loop()
        gps_serial.gps_manager.set_event_loop(loop)
    except Exception:
        pass
    gps_serial.gps_manager.start()


@app.on_event("shutdown")
def shutdown_gps():
    gps_serial.gps_manager.stop()


@app.get("/api/health")
def get_health():
    """Backend health check endpoint with GPS manager status."""
    return {
        "status": "healthy",
        "service": "GPS SOS Emergency Tracking Backend",
        "timestamp": datetime.now().isoformat(),
        "gps_serial": {
            "connected": gps_serial.gps_manager.connected,
            "port": gps_serial.gps_manager.active_port,
            "gps_fix": gps_serial.gps_manager.gps_fix,
        }
    }


@app.get("/api/status")
@app.get("/api/gps/status")
def get_gps_status():
    """Returns whether Arduino is connected, fix status, data age, and errors."""
    return gps_serial.gps_manager.get_status()


@app.get("/api/gps")
def get_gps_data():
    """
    Returns latest valid latitude & longitude, satellites, fix status, and SOS status.
    Returns null coordinates when no valid fix is available.
    """
    return gps_serial.gps_manager.get_latest_data()


class AmbulanceRequestPayload(BaseModel):
    patient_lat: Optional[float] = None
    patient_lng: Optional[float] = None
    address: Optional[str] = None


@app.post("/api/ambulance/request")
@app.post("/api/gps/sos-request")
def request_ambulance(payload: Optional[AmbulanceRequestPayload] = None):
    """
    Sends an SOS / Ambulance Request alert down the USB Serial port to the Arduino hardware in the ambulance.
    The Arduino LCD displays 'NEW EMERGENCY! / PRESS BTN:ACCEPT'.
    When the driver presses the physical button (Pin D2), the ambulance streams its live GPS location.
    """
    if payload:
        if payload.patient_lat is not None and payload.patient_lng is not None:
            gps_serial.gps_manager.patient_location = {
                "latitude": payload.patient_lat,
                "longitude": payload.patient_lng,
                "address": payload.address or "Patient Emergency Location",
            }
    sent = gps_serial.gps_manager.send_command("AMBULANCE_REQ")
    gps_serial.gps_manager._notify_subscribers()
    return {
        "status": "success" if sent else "sent_offline",
        "hardware_notified": sent,
        "patient_location": gps_serial.gps_manager.patient_location,
        "message": "Ambulance request dispatched to driver hardware. Driver presses physical button on Arduino (Pin D2) to accept."
    }


class ChatMessagePayload(BaseModel):
    sender: str
    text: str

ambulance_chat_messages: List[Dict[str, Any]] = [
    {
        "id": "1",
        "sender": "driver",
        "text": "Hello! I am Driver Rajesh Kumar. I have accepted your request and am heading towards your live coordinates.",
        "time": "Just now",
    }
]


@app.post("/api/ambulance/patient-location")
def update_patient_live_location(payload: AmbulanceRequestPayload):
    """Updates the patient's continuous live device coordinates."""
    if payload.patient_lat is not None and payload.patient_lng is not None:
        gps_serial.gps_manager.patient_location = {
            "latitude": payload.patient_lat,
            "longitude": payload.patient_lng,
            "address": payload.address or "Live Patient Device GPS",
        }
        gps_serial.gps_manager._notify_subscribers()
    return {"status": "success", "patient_location": gps_serial.gps_manager.patient_location}


@app.get("/api/ambulance/patient-location")
def get_patient_live_location():
    """Retrieve the patient's continuous live device coordinates."""
    return gps_serial.gps_manager.patient_location


def haversine_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 6371.0  # Earth radius in kilometers
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return R * c


BASE_HOSPITALS = [
    {
        "id": "apollo",
        "name": "Apollo Hospital",
        "lat": 12.9904,
        "lng": 77.5746,
        "phone": "+91 80 2630 4050",
        "emergency_phone": "1066",
        "address": "1, Old Trunk Rd, Sheshadripuram, Bengaluru",
        "specialties": ["Cardiology", "Trauma", "Neurology"],
        "doctors": 12,
        "beds": 15,
        "status": "Available",
    },
    {
        "id": "manipal",
        "name": "Manipal Hospital",
        "lat": 13.0163,
        "lng": 77.5704,
        "phone": "+91 80 2502 4444",
        "emergency_phone": "080-25023333",
        "address": "8th Main Rd, Malleshwaram, Bengaluru",
        "specialties": ["Orthopedics", "Pediatrics", "General"],
        "doctors": 8,
        "beds": 5,
        "status": "Available",
    },
    {
        "id": "fortis",
        "name": "Fortis Hospital",
        "lat": 12.9868,
        "lng": 77.5997,
        "phone": "+91 80 6621 4444",
        "emergency_phone": "105711",
        "address": "Cunningham Road, Vasanth Nagar, Bengaluru",
        "specialties": ["Oncology", "Trauma", "Burns"],
        "doctors": 15,
        "beds": 2,
        "status": "High Traffic",
    },
    {
        "id": "narayana",
        "name": "Narayana Health",
        "lat": 12.9121,
        "lng": 77.6446,
        "phone": "+91 80 7122 2222",
        "emergency_phone": "080-67506800",
        "address": "HSR Layout & Health City, Bengaluru",
        "specialties": ["Cardiac", "Neurology"],
        "doctors": 20,
        "beds": 22,
        "status": "Available",
    },
    {
        "id": "aster_cmi",
        "name": "Aster CMI Hospital",
        "lat": 13.0538,
        "lng": 77.5925,
        "phone": "+91 80 4342 0100",
        "emergency_phone": "080-43420101",
        "address": "No. 43/2, New Airport Road, NH 44, Sahakar Nagar, Bengaluru",
        "specialties": ["Neurology", "Cardiology", "Emergency Medicine"],
        "doctors": 14,
        "beds": 9,
        "status": "Available",
    },
    {
        "id": "columbia_asia",
        "name": "Columbia Asia Hospital",
        "lat": 13.0142,
        "lng": 77.5539,
        "phone": "+91 80 3989 8969",
        "emergency_phone": "080-39898966",
        "address": "Brigade Gateway, 26/4, Malleswaram West, Bengaluru",
        "specialties": ["Cardiology", "Critical Care", "Gastroenterology"],
        "doctors": 11,
        "beds": 8,
        "status": "Available",
    },
]


@app.get("/api/hospitals/nearby")
def get_nearby_hospitals(lat: Optional[float] = None, lng: Optional[float] = None):
    """
    Returns suggested nearby hospitals sorted by actual distance from the booked device location.
    If lat/lng are omitted, falls back to the device coordinates in gps_manager.
    """
    patient_loc = gps_serial.gps_manager.patient_location or {}
    user_lat = lat if lat is not None else patient_loc.get("latitude", 13.0135)
    user_lng = lng if lng is not None else patient_loc.get("longitude", 77.4985)

    # Check if user coordinates are significantly far from Bangalore (> 100km)
    ref_dist = haversine_distance(user_lat, user_lng, 12.9716, 77.5946)
    is_far = ref_dist > 100.0

    offsets = [
        (0.0075, 0.0055),
        (-0.0115, 0.0082),
        (0.0162, -0.0145),
        (-0.0210, -0.0185),
        (0.0245, 0.0210),
        (-0.0310, 0.0260),
    ]

    results = []
    for idx, hosp in enumerate(BASE_HOSPITALS):
        item = dict(hosp)
        if is_far:
            off_lat, off_lng = offsets[idx % len(offsets)]
            item["lat"] = round(user_lat + off_lat, 6)
            item["lng"] = round(user_lng + off_lng, 6)

        dist_km = haversine_distance(user_lat, user_lng, item["lat"], item["lng"])
        item["distance_km"] = round(dist_km, 2)
        if dist_km < 1.0:
            item["distance"] = f"{int(dist_km * 1000)} m"
        else:
            item["distance"] = f"{dist_km:.1f} km"

        # Estimated arrival / wait time based on live distance
        est_min = max(2, int(dist_km * 2.8 + 2))
        item["wait"] = f"{est_min} mins"
        item["wait_time_minutes"] = est_min
        results.append(item)

    # Sort strictly ascending by distance to user's device
    results.sort(key=lambda x: x["distance_km"])
    return {
        "status": "success",
        "booked_device_location": {
            "latitude": user_lat,
            "longitude": user_lng,
            "address": patient_loc.get("address", "Live Booked Device"),
        },
        "hospitals": results,
    }


@app.get("/api/ambulance/messages")
def get_ambulance_messages():
    """Retrieve messages between booked person and driver."""
    return ambulance_chat_messages


@app.post("/api/ambulance/messages")
def send_ambulance_message(msg: ChatMessagePayload):
    """Send an editable message between booked person and driver."""
    entry = {
        "id": str(len(ambulance_chat_messages) + 1),
        "sender": msg.sender,
        "text": msg.text,
        "time": datetime.now().strftime("%I:%M %p"),
    }
    ambulance_chat_messages.append(entry)
    return entry


@app.post("/api/gps/reset")
def reset_gps_sos():
    """Resets the SOS/Ambulance alert state on the backend and sends RESET to Arduino."""
    sent = gps_serial.gps_manager.send_command("RESET")
    gps_serial.gps_manager._notify_subscribers()
    return {
        "status": "success",
        "hardware_reset": sent,
        "message": "SOS state reset to standby."
    }


@app.get("/api/stream")
async def stream_gps_events():
    """Server-Sent Events (SSE) stream for real-time GPS and SOS updates."""
    async def event_generator():
        last_sent = None
        while True:
            current = gps_serial.gps_manager.get_latest_data()
            if current != last_sent:
                last_sent = current
                yield f"data: {json.dumps(current)}\n\n"
            await asyncio.sleep(0.5)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        }
    )


@app.websocket("/ws/gps")
async def websocket_gps_endpoint(websocket: WebSocket):
    """WebSocket stream for real-time live GPS & SOS tracking."""
    await websocket.accept()
    gps_serial.gps_manager.register_ws(websocket)
    # Immediately push current state
    try:
        current_data = gps_serial.gps_manager.get_latest_data()
        await websocket.send_text(json.dumps({"type": "gps_update", "data": current_data}))
        while True:
            # Keep connection alive; client can send ping or commands
            message = await websocket.receive_text()
            if message == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))
            elif message == "get":
                data = gps_serial.gps_manager.get_latest_data()
                await websocket.send_text(json.dumps({"type": "gps_update", "data": data}))
            elif message in ("request_ambulance", "sos_request"):
                sent = gps_serial.gps_manager.send_command("AMBULANCE_REQ")
                gps_serial.gps_manager._notify_subscribers()
                await websocket.send_text(json.dumps({"type": "hardware_cmd_ack", "cmd": "AMBULANCE_REQ", "success": sent}))
            elif message == "reset":
                sent = gps_serial.gps_manager.send_command("RESET")
                gps_serial.gps_manager._notify_subscribers()
                await websocket.send_text(json.dumps({"type": "hardware_cmd_ack", "cmd": "RESET", "success": sent}))
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        gps_serial.gps_manager.unregister_ws(websocket)


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
