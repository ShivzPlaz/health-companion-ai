import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Bot,
  Mic,
  Paperclip,
  Plus,
  Send,
  Settings,
  Stethoscope,
  Camera,
  FileText,
  Image as ImageIcon,
  MessageSquare,
  AlertTriangle,
  Phone,
  Trash2,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { getToken, signOut } from "@/lib/auth";
import { API_BASE_URL, apiFetch } from "@/lib/api";
import { useTranslation } from "react-i18next";

type ChatMessageResponse = {
  id: number;
  role: "assistant" | "user" | "system";
  content: string;
};

type SpeechRecognitionLike = {
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type SpeechRecognitionEventLike = {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string } & { isFinal?: boolean }>>;
};

declare global {
  interface Window {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  }
}

export const Route = createFileRoute("/_authenticated/chat")({
  head: () => ({
    meta: [
      { title: "Consultation Chat — NexCure AI" },
      {
        name: "description",
        content: "Chat with our AI healthcare assistant for preliminary guidance.",
      },
    ],
  }),
  component: ChatPage,
});

type Msg = {
  id: string;
  role: "ai" | "user" | "system";
  text: string;
  time: string;
  image?: string;
};
type Chat = { id: number; title: string };

function safeUUID(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    try {
      return crypto.randomUUID();
    } catch {
      // Insecure context fallback
    }
  }
  return "msg-" + Date.now().toString(36) + "-" + Math.random().toString(36).substring(2, 9);
}

function ChatPage() {
  const navigate = useNavigate();
  const [messages, setMessages] = useState<Msg[]>([
    {
      id: "init",
      role: "ai",
      text: "Hi! I'm NexCure. Tell me what's going on — your symptoms, when they started, and how severe they feel.",
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    },
  ]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [currentChatId, setCurrentChatId] = useState<number | null>(null);
  const [input, setInput] = useState("");
  const [isTyping, setIsTyping] = useState(false);
  const [emergency, setEmergency] = useState(false);
  const [attachedImage, setAttachedImage] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const { t } = useTranslation();

  // Initialize and fetch chats
  useEffect(() => {
    fetchChats(true);
  }, []);

  const fetchChats = async (selectFirst: boolean = true) => {
    try {
      const token = getToken();
      if (!token) {
        signOut();
        navigate({ to: "/login" });
        return;
      }
      const res = await apiFetch("/api/chats");
      if (res.ok) {
        const data = await res.json();
        setChats(data);
        if (selectFirst) {
          if (data.length > 0) {
            loadChat(data[0].id);
          } else {
            startNewChat();
          }
        }
      } else if (res.status === 401) {
        signOut();
        toast.error("Session expired. Please log in again.");
        navigate({ to: "/login" });
      } else {
        toast.error(`Backend returned status ${res.status}`);
      }
    } catch (e) {
      toast.error("Cannot connect to backend at " + API_BASE_URL + ". Make sure FastAPI is running.");
    }
  };

  const startNewChat = async (): Promise<number | null> => {
    try {
      const token = getToken();
      if (!token) {
        signOut();
        navigate({ to: "/login" });
        return null;
      }
      const res = await apiFetch("/api/chats", {
        method: "POST",
      });
      if (res.ok) {
        const data = await res.json();
        setChats((prev) => [data, ...prev.filter((c) => c.id !== data.id)]);
        setCurrentChatId(data.id);
        setMessages([
          {
            id: safeUUID(),
            role: "ai",
            text: "Hi! I'm NexCure. Tell me what's going on — your symptoms, when they started, and how severe they feel.",
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ]);
        toast.success(t("chat.new_consultation"));
        return data.id;
      } else if (res.status === 401) {
        signOut();
        toast.error("Session expired. Please log in again.");
        navigate({ to: "/login" });
        return null;
      } else {
        toast.error(`Could not create chat (${res.status}). Check backend.`);
      }
    } catch (e) {
      toast.error("Cannot connect to backend at " + API_BASE_URL + ". Is FastAPI running?");
    }
    return null;
  };

  const loadChat = async (id: number) => {
    setCurrentChatId(id);
    setMessages([]);
    try {
      const token = getToken();
      if (!token) {
        signOut();
        navigate({ to: "/login" });
        return;
      }
      const res = await apiFetch(`/api/chats/${id}/messages`);
      if (res.ok) {
        const data = (await res.json()) as ChatMessageResponse[];
        const loadedMsgs: Msg[] = data.map((m) => ({
          id: m.id.toString(),
          role: m.role === "assistant" ? "ai" : "user",
          text: m.content,
          time: "Previous",
        }));
        if (loadedMsgs.length === 0) {
          loadedMsgs.push({
            id: safeUUID(),
            role: "ai",
            text: "Hi! I'm NexCure. Tell me what's going on — your symptoms, when they started, and how severe they feel.",
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          });
        }
        setMessages(loadedMsgs);
      } else if (res.status === 401) {
        signOut();
        navigate({ to: "/login" });
      }
    } catch (e) {
      toast.error(t("chat.msg_error"));
    }
  };

  // Keep scroll at bottom
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, isTyping]);

  useEffect(() => {
    const handleNewChat = () => startNewChat();
    window.addEventListener("new-chat", handleNewChat);
    return () => window.removeEventListener("new-chat", handleNewChat);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setAttachedImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const toggleListening = () => {
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error(t("chat.speech_unsupported"));
      return;
    }

    const recognition = new SpeechRecognition();
    recognition.continuous = false;
    recognition.interimResults = true;

    const startInput = input;

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      let interimTranscript = "";
      let finalTranscript = "";
      for (let i = event.resultIndex; i < event.results.length; ++i) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result[0]?.isFinal) {
          finalTranscript += transcript;
        } else {
          interimTranscript += transcript;
        }
      }
      setInput((startInput ? startInput + " " : "") + finalTranscript + interimTranscript);
    };

    recognition.onerror = () => setIsListening(false);
    recognition.onend = () => setIsListening(false);

    recognitionRef.current = recognition;
    recognition.start();
    setIsListening(true);
  };

  const send = async (text?: string) => {
    if (isTyping) return;
    const value = (text ?? input).trim();
    if (!value && !attachedImage) return;
    const token = getToken();
    if (!token) {
      signOut();
      navigate({ to: "/login" });
      return;
    }
    let chatId = currentChatId;
    if (!chatId) {
      chatId = await startNewChat();
      if (!chatId) {
        toast.error("Backend unreachable. Please verify FastAPI backend is running on http://localhost:8000");
        return;
      }
    }

    const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const imgToSend = attachedImage;
    const newUserMsg: Msg = {
      id: safeUUID(),
      role: "user",
      text: value,
      time: now,
      image: imgToSend || undefined,
    };

    setMessages((m) => [...m, newUserMsg]);
    setInput("");
    setAttachedImage(null);
    setIsTyping(true);

    const isEmergency = /chest pain|can'?t breathe|stroke|unconscious|severe bleeding/i.test(value);
    setEmergency(isEmergency);

    if (isEmergency) {
      setTimeout(() => {
        setMessages((m) => [
          ...m,
          {
            id: safeUUID(),
            role: "ai",
            text: t("chat.emergency_ai"),
            time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ]);
        setIsTyping(false);
      }, 1100);
      return;
    }

    try {
      const currentAuthToken = getToken();
      if (!currentAuthToken) {
        signOut();
        navigate({ to: "/login" });
        return;
      }
      const res = await apiFetch(`/api/chats/${chatId}/messages`, {
        method: "POST",
        body: JSON.stringify({
          content: value,
          images: imgToSend ? [imgToSend] : undefined,
        }),
      });

      if (!res.ok) {
        if (res.status === 401) {
          signOut();
          navigate({ to: "/login" });
        }
        throw new Error("Backend returned an error (" + res.status + ")");
      }

      const data = await res.json();
      setMessages((m) => [
        ...m,
        {
          id: safeUUID(),
          role: "ai",
          text: data.reply,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);

      // Refresh chat list to update title without resetting active chat
      fetchChats(false);
    } catch (err) {
      console.error(err);
      toast.error(t("chat.backend_error"));
      setMessages((m) => [
        ...m,
        {
          id: safeUUID(),
          role: "ai",
          text: t("chat.backend_ai"),
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setIsTyping(false);
    }
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] bg-transparent">
      {/* Sidebar for chat history (Desktop only for simplicity here, but can adapt) */}
      <div className="hidden w-64 border-r border-border/60 glass sm:block">
        <div className="p-4 border-b border-border/60 flex items-center justify-between">
          <h2 className="font-semibold text-sm">{t("chat.conversations")}</h2>
          <Button variant="ghost" size="icon" onClick={startNewChat}>
            <Plus className="h-4 w-4" />
          </Button>
        </div>
        <ScrollArea className="h-[calc(100vh-8rem)]">
          <div className="flex flex-col gap-1 p-2">
            {chats.map((c) => (
              <Button
                key={c.id}
                variant={currentChatId === c.id ? "secondary" : "ghost"}
                className="justify-start text-xs font-normal h-8"
                onClick={() => loadChat(c.id)}
              >
                <MessageSquare className="mr-2 h-3 w-3 shrink-0" />
                <span className="truncate">{c.title}</span>
              </Button>
            ))}
          </div>
        </ScrollArea>
      </div>

      {/* Main Chat Area */}
      <div className="flex flex-1 flex-col relative overflow-hidden">
        <header className="flex items-center justify-between border-b border-border/60 glass px-4 py-3 sm:px-6">
          <div>
            <h1 className="text-sm font-semibold">
              {chats.find((c) => c.id === currentChatId)?.title || t("chat.title")}
            </h1>
            <p className="text-xs text-muted-foreground">{t("chat.subtitle")}</p>
          </div>
        </header>

        <AnimatePresence>
          {emergency && (
            <motion.div
              initial={{ opacity: 0, y: -10, height: 0 }}
              animate={{ opacity: 1, y: 0, height: "auto" }}
              exit={{ opacity: 0, y: -10, height: 0 }}
              className="border-b border-destructive/30 bg-destructive/10"
            >
              <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
                <div className="flex items-center gap-3">
                  <AlertTriangle className="h-5 w-5 text-destructive" />
                  <div>
                    <p className="text-sm font-semibold text-destructive">
                      {t("chat.emergency_title")}
                    </p>
                    <p className="text-xs text-muted-foreground">{t("chat.emergency_desc")}</p>
                  </div>
                </div>
                <Button variant="destructive" size="sm">
                  <Phone className="mr-1.5 h-4 w-4" /> 911
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <ScrollArea className="min-h-0 flex-1" ref={scrollRef as never}>
          <div className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6 pb-32">
            {messages.map((m) => (
              <Bubble key={m.id} msg={m} />
            ))}
            {isTyping && <TypingBubble />}
          </div>
        </ScrollArea>

        <div className="shrink-0 border-t border-border/60 glass">
          <div className="mx-auto max-w-3xl px-4 py-3 sm:px-6">
            <div className="flex flex-wrap gap-2 pb-3">
              {["Headache", "Fever", "Cough", "Stomach pain"].map((q) => (
                <button
                  key={q}
                  onClick={() => send(`I have a ${q.toLowerCase()}`)}
                  className="rounded-full border border-border liquid-glass px-3 py-1 text-xs hover:bg-accent/50"
                >
                  {q}
                </button>
              ))}
            </div>
            {attachedImage && (
              <div className="relative mb-2 inline-block">
                <img
                  src={attachedImage}
                  alt="Preview"
                  className="h-16 w-16 rounded-md object-cover border border-border"
                />
                <button
                  onClick={() => setAttachedImage(null)}
                  className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-destructive text-[10px] text-white shadow-sm hover:bg-destructive/90"
                >
                  ✕
                </button>
              </div>
            )}
            <form
              className="flex items-end gap-2 border-border/60 p-2 shadow-card liquid-glass rounded-xl"
              onSubmit={(event) => {
                event.preventDefault();
                void send();
              }}
            >
              <input
                type="file"
                accept="image/*"
                className="hidden"
                ref={fileInputRef}
                onChange={handleImageUpload}
              />

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button type="button" variant="ghost" size="icon" aria-label="Attach file">
                    <Paperclip className="h-5 w-5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" side="top" className="mb-2 w-48">
                  <DropdownMenuItem
                    onClick={() => fileInputRef.current?.click()}
                    className="cursor-pointer"
                  >
                    <ImageIcon className="mr-2 h-4 w-4" />
                    <span>{t("chat.upload_image")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => fileInputRef.current?.click()}
                    className="cursor-pointer hidden sm:flex"
                  >
                    <Camera className="mr-2 h-4 w-4" />
                    <span>{t("chat.take_photo")}</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => toast.info(t("chat.doc_soon"))}
                    className="cursor-pointer"
                  >
                    <FileText className="mr-2 h-4 w-4" />
                    <span>{t("chat.upload_doc")}</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                disabled={isTyping}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder={isListening ? t("chat.listening") : t("chat.placeholder")}
                className="border-0 bg-transparent shadow-none focus-visible:ring-0"
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label="Voice"
                onClick={toggleListening}
                className={isListening ? "text-destructive animate-pulse" : ""}
              >
                <Mic className="h-5 w-5" />
              </Button>
              <Button
                type="button"
                onClick={() => void send()}
                disabled={isTyping || (!input.trim() && !attachedImage)}
                aria-label={isTyping ? t("chat.sending") : t("chat.send")}
                size="icon"
                className="liquid-glass text-foreground hover:opacity-95 border border-border/50 cursor-pointer"
              >
                {isTyping ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </form>
            {isTyping && (
              <p className="mt-1 text-center text-[11px] text-muted-foreground" role="status">
                {t("chat.sending")}
              </p>
            )}
            <p className="mt-2 text-center text-[11px] text-muted-foreground">
              {t("chat.disclaimer")}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function renderInline(str: string): React.ReactNode {
  const parts = str.split(/(\*\*.*?\*\*|\*.*?\*|`.*?`)/g);
  return parts.map((part, i) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length >= 4) {
      return (
        <strong key={i} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length >= 2) {
      return (
        <em key={i} className="italic text-foreground/90">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length >= 2) {
      return (
        <code key={i} className="px-1.5 py-0.5 rounded bg-muted/60 font-mono text-xs text-primary">
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

type ParsedBlock =
  | { type: "heading"; level: number; text: string }
  | { type: "ol"; items: { num: string; text: string }[] }
  | { type: "ul"; items: { text: string }[] }
  | { type: "p"; text: string };

function FormattedMessage({ text }: { text: string }) {
  if (!text) return null;

  // Normalize line endings and separate inline points/headers if squashed
  const normalized = text
    .replace(/\r\n/g, "\n")
    .replace(/\\n/g, "\n")
    .replace(/(\s+)(?=\d+[\.\)]\s+)/g, "\n")
    .replace(/(\s+)(?=\*\*[^*]+:\*\*)/g, "\n\n");

  const lines = normalized.split("\n");
  const blocks: ParsedBlock[] = [];
  let currentList:
    | { type: "ol"; items: { num: string; text: string }[] }
    | { type: "ul"; items: { text: string }[] }
    | null = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (currentList) {
        blocks.push(currentList);
        currentList = null;
      }
      continue;
    }

    // Numbered list item: 1. Item or 1) Item
    const numMatch = trimmed.match(/^(\d+)[\.\)]\s+(.*)$/);
    if (numMatch) {
      if (!currentList || currentList.type !== "ol") {
        if (currentList) blocks.push(currentList);
        currentList = { type: "ol", items: [] };
      }
      currentList.items.push({ num: numMatch[1], text: numMatch[2] });
      continue;
    }

    // Bullet list item: - Item, * Item, • Item
    const bulletMatch = trimmed.match(/^[-*•]\s+(.*)$/);
    if (bulletMatch) {
      if (!currentList || currentList.type !== "ul") {
        if (currentList) blocks.push(currentList);
        currentList = { type: "ul", items: [] };
      }
      currentList.items.push({ text: bulletMatch[1] });
      continue;
    }

    if (currentList) {
      blocks.push(currentList);
      currentList = null;
    }

    // Markdown heading: #, ##, ###
    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({ type: "heading", level: headingMatch[1].length, text: headingMatch[2] });
      continue;
    }

    // Standalone bold heading: **What to do:** or **Possible Causes:**
    const boldHeaderMatch = trimmed.match(/^\*\*([^*]+)\*\*$/);
    if (boldHeaderMatch) {
      blocks.push({ type: "heading", level: 3, text: boldHeaderMatch[1] });
      continue;
    }

    blocks.push({ type: "p", text: trimmed });
  }

  if (currentList) {
    blocks.push(currentList);
  }

  return (
    <div className="space-y-2 leading-relaxed text-sm">
      {blocks.map((block, idx) => {
        if (block.type === "heading") {
          return (
            <div
              key={idx}
              className={`font-semibold flex items-center gap-1.5 ${
                block.level <= 2
                  ? "text-base font-bold text-foreground pt-3 pb-1 border-b border-border/40"
                  : "text-sm text-primary pt-2 pb-0.5"
              }`}
            >
              <span className="w-1.5 h-3.5 rounded bg-primary inline-block" />
              <span>{renderInline(block.text)}</span>
            </div>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={idx} className="space-y-2 my-2 pl-0.5">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="flex items-start gap-2.5 text-sm leading-relaxed">
                  <span className="shrink-0 flex items-center justify-center w-5 h-5 rounded-full bg-primary/20 text-primary font-bold text-xs mt-0.5 border border-primary/30">
                    {item.num}
                  </span>
                  <div className="flex-1 text-foreground/90 pt-0.5">{renderInline(item.text)}</div>
                </li>
              ))}
            </ol>
          );
        }
        if (block.type === "ul") {
          return (
            <ul key={idx} className="space-y-2 my-2 pl-0.5">
              {block.items.map((item, itemIdx) => (
                <li key={itemIdx} className="flex items-start gap-2.5 text-sm leading-relaxed">
                  <span className="shrink-0 w-2 h-2 rounded-full bg-primary mt-2 shadow-sm" />
                  <div className="flex-1 text-foreground/90">{renderInline(item.text)}</div>
                </li>
              ))}
            </ul>
          );
        }
        return (
          <p key={idx} className="text-sm leading-relaxed text-foreground/90">
            {renderInline(block.text)}
          </p>
        );
      })}
    </div>
  );
}

function Bubble({ msg }: { msg: Msg }) {
  const { t } = useTranslation();
  const isAi = msg.role === "ai";
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className={`flex gap-3 ${isAi ? "" : "flex-row-reverse"}`}
    >
      <div
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full liquid-glass text-foreground border border-border/30`}
      >
        {isAi ? (
          <Bot className="h-4 w-4" />
        ) : (
          <span className="text-xs font-semibold">{t("chat.you")}</span>
        )}
      </div>
      <div className={`max-w-[78%] ${isAi ? "" : "items-end"}`}>
        <div
          className={`rounded-2xl px-4 py-3 text-sm leading-relaxed liquid-glass text-foreground ${!isAi && "border border-primary/50"}`}
        >
          {msg.image && (
            <img
              src={msg.image}
              alt="Attached"
              className="mb-2 max-h-48 rounded-md object-cover border border-border/30"
            />
          )}
          {isAi ? <FormattedMessage text={msg.text} /> : <div className="whitespace-pre-wrap">{msg.text}</div>}
        </div>
        <p className={`mt-1 text-[11px] text-muted-foreground ${isAi ? "" : "text-right"}`}>
          {msg.time}
        </p>
      </div>
    </motion.div>
  );
}

function TypingBubble() {
  return (
    <div className="flex gap-3">
      <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full liquid-glass text-foreground border border-border/30">
        <Bot className="h-4 w-4" />
      </div>
      <div className="flex items-center gap-1 rounded-2xl bg-muted px-4 py-3">
        <span className="typing-dot h-2 w-2 rounded-full bg-muted-foreground" />
        <span className="typing-dot h-2 w-2 rounded-full bg-muted-foreground" />
        <span className="typing-dot h-2 w-2 rounded-full bg-muted-foreground" />
      </div>
    </div>
  );
}
