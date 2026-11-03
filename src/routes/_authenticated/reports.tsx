import { createFileRoute } from "@tanstack/react-router";
import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  FileText,
  UploadCloud,
  Brain,
  Loader2,
  CheckCircle2,
  Clock,
  Plus,
  Trash2,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({
    meta: [
      { title: "Lab Report Analyzer — NexCure AI" },
      {
        name: "description",
        content: "Upload a medical document or lab report for AI simplification.",
      },
    ],
  }),
  component: ReportsPage,
});

type SavedReport = {
  id: number;
  user_id: number;
  file_name: string;
  file_type: "pdf" | "image";
  analysis: string;
  created_at: string;
  file_data?: string | null;
};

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

function FormattedAnalysis({ text }: { text: string }) {
  if (!text) return null;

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

    const numMatch = trimmed.match(/^(\d+)[\.\)]\s+(.*)$/);
    if (numMatch) {
      if (!currentList || currentList.type !== "ol") {
        if (currentList) blocks.push(currentList);
        currentList = { type: "ol", items: [] };
      }
      currentList.items.push({ num: numMatch[1], text: numMatch[2] });
      continue;
    }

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

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/);
    if (headingMatch) {
      blocks.push({ type: "heading", level: headingMatch[1].length, text: headingMatch[2] });
      continue;
    }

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

function ReportsPage() {
  const { t } = useTranslation();
  const [image, setImage] = useState<string | null>(null);
  const [fileType, setFileType] = useState<"image" | "pdf" | null>(null);
  const [fileName, setFileName] = useState<string>("Medical_Report.pdf");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<string | null>(null);
  const [reports, setReports] = useState<SavedReport[]>([]);
  const [selectedReportId, setSelectedReportId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetchReportHistory();
  }, []);

  const fetchReportHistory = async () => {
    try {
      const res = await apiFetch("/api/reports");
      if (res.ok) {
        const data = (await res.json()) as SavedReport[];
        setReports(data);
      }
    } catch (e) {
      console.error("Failed to fetch reports:", e);
    }
  };

  const selectReport = (report: SavedReport) => {
    setSelectedReportId(report.id);
    setAnalysis(report.analysis);
    setFileName(report.file_name);
    setFileType(report.file_type);
    if (report.file_data) {
      setImage(report.file_data);
    }
  };

  const startNewAnalysis = () => {
    setSelectedReportId(null);
    setImage(null);
    setFileType(null);
    setAnalysis(null);
    setFileName("Medical_Report.pdf");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const deleteReport = async (e: React.MouseEvent, id: number) => {
    e.stopPropagation();
    try {
      const res = await apiFetch(`/api/reports/${id}`, { method: "DELETE" });
      if (res.ok) {
        setReports((prev) => prev.filter((r) => r.id !== id));
        if (selectedReportId === id) {
          startNewAnalysis();
        }
        toast.success("Report deleted from history");
      }
    } catch {
      toast.error("Failed to delete report");
    }
  };

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
      setFileName(file.name);
      setSelectedReportId(null);
      const reader = new FileReader();
      reader.onloadend = () => {
        setImage(reader.result as string);
        setFileType(isPdf ? "pdf" : "image");
        setAnalysis(null);
      };
      reader.readAsDataURL(file);
    }
  };

  const analyzeReport = async () => {
    if (!image) return;
    setIsAnalyzing(true);

    try {
      const res = await apiFetch("/api/reports/analyze", {
        method: "POST",
        body: JSON.stringify({
          image,
          file_name: fileName,
          file_type: fileType,
        }),
      });

      if (!res.ok) throw new Error("Failed to analyze");
      const savedReport = (await res.json()) as SavedReport;
      setAnalysis(savedReport.analysis);
      setSelectedReportId(savedReport.id);
      setReports((prev) => [savedReport, ...prev.filter((r) => r.id !== savedReport.id)]);
      toast.success("Report analysis complete and saved to history!");
    } catch (err) {
      console.error(err);
      toast.error(t("reports.error_failed"));
    } finally {
      setIsAnalyzing(false);
    }
  };

  return (
    <div className="bg-transparent min-h-[calc(100vh-4rem)] flex flex-col">
      <header className="flex items-center justify-between border-b border-border/60 glass px-4 py-3 sm:px-6">
        <div>
          <h1 className="text-sm font-semibold">{t("reports.title")}</h1>
          <p className="text-xs text-muted-foreground">{t("reports.subtitle")}</p>
        </div>
      </header>

      <div className="flex-1 overflow-auto p-4 sm:p-6 w-full max-w-5xl mx-auto space-y-4">
        {/* Report History Bar */}
        <div className="glass rounded-xl p-3 border border-border/50 flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <Clock className="h-3.5 w-3.5 text-primary" />
              <span>Saved Report History ({reports.length})</span>
            </div>
            <Button
              variant="outline"
              size="sm"
              onClick={startNewAnalysis}
              className="h-7 text-xs gap-1 border-primary/30 hover:border-primary"
            >
              <Plus className="h-3.5 w-3.5 text-primary" />
              New Upload
            </Button>
          </div>

          {reports.length === 0 ? (
            <p className="text-xs text-muted-foreground/80 py-1">
              No saved reports yet. Upload and analyze a report to preserve it in your medical history.
            </p>
          ) : (
            <div className="flex gap-2 overflow-x-auto pb-1 pt-0.5">
              {reports.map((rep) => (
                <div
                  key={rep.id}
                  onClick={() => selectReport(rep)}
                  className={`flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs border cursor-pointer shrink-0 transition-all ${
                    selectedReportId === rep.id
                      ? "bg-primary/20 border-primary text-foreground font-medium shadow-sm"
                      : "liquid-glass border-border/50 text-muted-foreground hover:text-foreground hover:border-border"
                  }`}
                >
                  <FileText className="h-3.5 w-3.5 text-primary shrink-0" />
                  <div className="flex flex-col text-left max-w-[170px]">
                    <span className="truncate font-medium">{rep.file_name}</span>
                    <span className="text-[10px] text-muted-foreground">{rep.created_at}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => deleteReport(e, rep.id)}
                    className="ml-1 p-0.5 rounded hover:bg-destructive/20 hover:text-destructive transition-colors"
                    title="Delete report"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Main Side-by-Side Analysis Grid */}
        <div className="grid gap-6 md:grid-cols-2">
          <Card className="border-border/60 p-6 shadow-card flex flex-col h-[520px] liquid-glass">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold">{t("reports.upload_title")}</h2>
              {selectedReportId && (
                <span className="text-xs text-primary px-2 py-0.5 rounded-full bg-primary/10 border border-primary/30">
                  Viewing Saved
                </span>
              )}
            </div>
            <div className="flex-1 border-2 border-dashed border-border rounded-xl flex flex-col items-center justify-center p-6 text-center relative overflow-hidden glass">
              <input
                type="file"
                accept="image/*,.pdf,application/pdf"
                className="hidden"
                ref={fileInputRef}
                onChange={handleImageUpload}
              />

              {image ? (
                <>
                  {fileType === "pdf" ? (
                    <iframe
                      src={image}
                      title="Lab report PDF preview"
                      className="absolute inset-0 h-full w-full border-0"
                    />
                  ) : (
                    <img
                      src={image}
                      alt="Report preview"
                      className="absolute inset-0 w-full h-full object-contain p-2"
                    />
                  )}
                  <div className="absolute inset-0 bg-background/50 flex items-center justify-center opacity-0 hover:opacity-100 transition-opacity">
                    <Button variant="secondary" onClick={() => fileInputRef.current?.click()}>
                      {t("reports.change_image")}
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <UploadCloud className="h-12 w-12 text-muted-foreground mb-4" />
                  <h3 className="font-medium text-lg">{t("reports.select_file")}</h3>
                  <p className="text-sm text-muted-foreground mt-2 max-w-xs">
                    {t("reports.upload_desc")}
                  </p>
                  <Button className="mt-6" onClick={() => fileInputRef.current?.click()}>
                    {t("reports.browse_files")}
                  </Button>
                </>
              )}
            </div>
            <div className="mt-4">
              <Button
                onClick={analyzeReport}
                disabled={!image || isAnalyzing}
                className="w-full liquid-glass text-foreground shadow-soft border border-border/50 cursor-pointer"
              >
                {isAnalyzing ? (
                  <>
                    <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t("reports.analyzing")}
                  </>
                ) : (
                  <>
                    <Brain className="mr-2 h-4 w-4" /> {t("reports.translate")}
                  </>
                )}
              </Button>
            </div>
          </Card>

          <Card className="border-border/60 p-6 shadow-card h-[520px] flex flex-col liquid-glass">
            <div className="flex items-center gap-2 mb-4">
              <FileText className="h-5 w-5 text-primary" />
              <h2 className="text-base font-semibold">{t("reports.simplified_analysis")}</h2>
            </div>

            <div className="flex-1 overflow-auto glass rounded-xl p-4 border border-border/50">
              <AnimatePresence mode="wait">
                {!image && !analysis && !isAnalyzing && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="h-full flex flex-col items-center justify-center text-muted-foreground text-center"
                  >
                    <Brain className="h-10 w-10 mb-3 opacity-20" />
                    <p className="text-sm">{t("reports.upload_placeholder")}</p>
                  </motion.div>
                )}
                {isAnalyzing && (
                  <motion.div
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="h-full flex flex-col items-center justify-center text-primary"
                  >
                    <Loader2 className="h-10 w-10 animate-spin mb-4" />
                    <p className="text-sm font-medium animate-pulse">{t("reports.reading")}</p>
                  </motion.div>
                )}
                {analysis && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="max-w-none space-y-3"
                  >
                    <div className="flex items-center gap-2 text-success font-medium pb-2 border-b border-border/40 text-xs">
                      <CheckCircle2 className="h-4 w-4 text-emerald-500" />
                      <span>{t("reports.analysis_complete")}</span>
                      {selectedReportId && (
                        <span className="ml-auto text-[11px] text-muted-foreground">Saved to Records</span>
                      )}
                    </div>
                    <FormattedAnalysis text={analysis} />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
