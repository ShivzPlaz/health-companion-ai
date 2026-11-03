from sqlalchemy import Boolean, Column, Integer, String, ForeignKey, Text
from sqlalchemy.orm import relationship
from database import Base

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, unique=True, index=True)
    hashed_password = Column(String)
    name = Column(String)
    is_active = Column(Boolean, default=True)

    chats = relationship("Chat", back_populates="owner")
    reports = relationship("LabReport", back_populates="user")

class Chat(Base):
    __tablename__ = "chats"

    id = Column(Integer, primary_key=True, index=True)
    title = Column(String, index=True)
    owner_id = Column(Integer, ForeignKey("users.id"))

    owner = relationship("User", back_populates="chats")
    messages = relationship("Message", back_populates="chat")

class Message(Base):
    __tablename__ = "messages"

    id = Column(Integer, primary_key=True, index=True)
    chat_id = Column(Integer, ForeignKey("chats.id"))
    role = Column(String) # 'user' or 'assistant'
    content = Column(Text)
    
    chat = relationship("Chat", back_populates="messages")

class Doctor(Base):
    __tablename__ = "doctors"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, index=True)
    specialty = Column(String)
    hospital = Column(String)
    rating = Column(String)
    image = Column(String, nullable=True)

    appointments = relationship("Appointment", back_populates="doctor")

class Appointment(Base):
    __tablename__ = "appointments"

    id = Column(Integer, primary_key=True, index=True)
    patient_id = Column(Integer, ForeignKey("users.id"))
    doctor_id = Column(Integer, ForeignKey("doctors.id"))
    date = Column(String)
    time = Column(String)
    status = Column(String, default="upcoming") # upcoming, completed, cancelled

    doctor = relationship("Doctor", back_populates="appointments")

class Medication(Base):
    __tablename__ = "medications"
    
    id = Column(Integer, primary_key=True, index=True)
    patient_id = Column(Integer, ForeignKey("users.id"))
    name = Column(String)
    dosage = Column(String)
    time = Column(String)
    time_of_day = Column(String, default="morning")
    food_timing = Column(String, default="after_food")
    duration_days = Column(Integer, default=0)
    start_date = Column(String, default="")
    frequency = Column(Integer, default=1)
    second_time = Column(String, nullable=True)
    taken = Column(Boolean, default=False)
    image = Column(Text, nullable=True)

class LabReport(Base):
    __tablename__ = "lab_reports"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id"))
    file_name = Column(String, default="Medical_Report.pdf")
    file_type = Column(String, default="pdf") # 'pdf' or 'image'
    file_data = Column(Text, nullable=True) # base64 data preview
    analysis = Column(Text)
    created_at = Column(String)

    user = relationship("User", back_populates="reports")
