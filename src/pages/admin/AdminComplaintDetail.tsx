import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Edit3,
  EyeOff,
  MapPin,
  MessageSquare,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  ThumbsUp,
  Volume2,
  Wrench,
  X,
} from "lucide-react";
import { useComplaint, useComplaints } from "@/store/ComplaintsContext";
import { useToast } from "@/store/ToastContext";
import { Panel } from "@/components/admin/Panel";
import { PriorityScorePanel } from "@/components/complaint/PriorityScore";
import { StatusTimeline } from "@/components/complaint/StatusTimeline";
import { CityMap } from "@/components/map/CityMap";
import { Avatar, EmptyState } from "@/components/ui/Avatar";
import { PriorityChip, StatusChip, Tag } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CATEGORIES, categoryMeta } from "@/lib/constants";
import { cn, formatDate, timeAgo } from "@/lib/utils";
import type { CategoryId, StatusId } from "@/types";

const ACTIONS: {
  status: StatusId;
  label: string;
  description: string;
  icon: typeof Search;
}[] = [
  {
    status: "review",
    label: "Mark Under Review",
    description: "Validate details and assign a ward officer",
    icon: Search,
  },
  {
    status: "progress",
    label: "Mark In Progress",
    description: "Field crew dispatched to the location",
    icon: Wrench,
  },
  {
    status: "resolved",
    label: "Mark Resolved",
    description: "Work completed and verified on site",
    icon: CheckCircle2,
  },
];

const AUTHORITY_BY_CATEGORY: Partial<Record<CategoryId, string>> = {
  roads: "@GHMCRoads",
  water: "@WaterBoard",
  drainage: "@CityDrainage",
  electricity: "@CityElectricityDept",
  waste: "@GHMCSanitation",
};

export default function AdminComplaintDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { complaints, updateStatus, updateComplaint, escalateComplaint, addStaffNote } = useComplaints();
  const complaint = useComplaint(id);
  const [note, setNote] = useState("");
  const [isResolving, setIsResolving] = useState(false);
  const [resolution, setResolution] = useState("");

  // Escalation modal state
  const [isEscalateOpen, setIsEscalateOpen] = useState(false);
  const [authorityTag, setAuthorityTag] = useState("");
  const [escalationSla, setEscalationSla] = useState("Urgent 24hr");
  const [escalationNote, setEscalationNote] = useState("");

  // Edit AI modal state
  const [isEditAiOpen, setIsEditAiOpen] = useState(false);
  const [editCategory, setEditCategory] = useState<CategoryId>(complaint?.category ?? "roads");
  const [editAiSummary, setEditAiSummary] = useState(complaint?.aiSummary ?? "");
  const [editSeverity, setEditSeverity] = useState(complaint?.factors?.severity ?? 80);

  if (!complaint) {
    return (
      <EmptyState
        icon={Search}
        title="Complaint not found"
        description="This complaint could not be found or may have been removed."
        action={<Button onClick={() => navigate("/admin/complaints")}>Back to complaints</Button>}
      />
    );
  }

  const category = categoryMeta(complaint.category);
  const Icon = category.icon;
  const currentIndex = ["submitted", "review", "progress", "resolved"].indexOf(complaint.status);

  // The store shows the success message; this reports a failed save instead of staying silent.
  const save = async (action: () => Promise<void>) => {
    try {
      await action();
      return true;
    } catch (error) {
      toast({
        title: "Could not save",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "error",
      });
      return false;
    }
  };

  const changeStatus = (status: StatusId) => {
    // Closing a complaint needs a note on what was done.
    if (status === "resolved") setIsResolving(true);
    else void save(() => updateStatus(complaint.id, status));
  };

  const resolve = async () => {
    if (await save(() => updateStatus(complaint.id, "resolved", resolution.trim()))) {
      setIsResolving(false);
      setResolution("");
    }
  };

  const saveAssignment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const department = String(form.get("department") ?? "").trim();
    const official = String(form.get("official") ?? "").trim();
    const days = Number(form.get("days") ?? 0);
    if (!department && !official && !days) {
      toast({ title: "Enter a department, officer or deadline", variant: "error" });
      return;
    }
    await save(() =>
      updateComplaint(complaint.id, {
        assignedDepartment: department || undefined,
        assignedOfficial: official || undefined,
        slaDays: days || undefined,
      })
    );
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <Link
          to="/admin/complaints"
          className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-slate-500 transition hover:text-slate-900"
        >
          <ArrowLeft size={14} />
          All complaints
        </Link>
        <div className="flex items-center gap-1.5 text-[10.5px] text-slate-400">
          <span>Complaints</span>
          <ChevronRight size={11} />
          <span className="font-mono font-medium text-slate-600">{complaint.id}</span>
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold", category.tint)}>
              <Icon size={11} />
              {category.label}
            </span>
            <StatusChip status={complaint.status} invalid={complaint.invalid} size="sm" />
            <PriorityChip priority={complaint.priority} score={complaint.score} size="sm" />
            <Tag tone="neutral">{complaint.id}</Tag>
            {complaint.escalatedTo && (
              <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800">
                <Building2 size={11} /> {complaint.escalatedTo}
              </span>
            )}
            {complaint.aiEdited && (
              <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                <Check size={10} /> Edited by Admin
              </span>
            )}
          </div>
          <h2 className="max-w-2xl text-[20px] font-extrabold leading-tight sm:text-[24px]">
            {complaint.title}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] text-slate-500">
            <span className="inline-flex items-center gap-1">
              <MapPin size={12} className="text-slate-400" />
              {complaint.location}
            </span>
            <span>Submitted {formatDate(complaint.date)}</span>
            <span>Updated {timeAgo(complaint.updated)}</span>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              navigator.clipboard?.writeText(complaint.id);
              toast({ title: "Complaint ID copied", variant: "info" });
            }}
          >
            <Copy size={13} /> Copy ID
          </Button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-4">
          <Panel title="Evidence" subtitle="Citizen-uploaded evidence & recordings" flush>
            {complaint.photo ? (
              <div className="relative">
                <img
                  src={complaint.photo}
                  alt={`Evidence for ${complaint.title}`}
                  className="h-60 w-full object-cover sm:h-80"
                />
                <div className="absolute left-3 top-3 flex gap-1.5">
                  <span className="rounded-md bg-white/90 px-2 py-1 text-[10px] font-semibold text-slate-600 backdrop-blur">
                    1 image
                  </span>
                  <span className="rounded-md bg-white/90 px-2 py-1 text-[10px] font-semibold text-slate-600 backdrop-blur">
                    Uploaded {formatDate(complaint.date, { month: "short", day: "numeric" })}
                  </span>
                </div>
              </div>
            ) : complaint.audio ? (
              <div className="p-4 sm:p-5 bg-slate-50">
                <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <Volume2 size={16} className="text-brand-600" />
                  <span>Citizen Voice Note Recording</span>
                </div>
                <audio controls src={complaint.audio} className="w-full h-11 rounded-lg" />
              </div>
            ) : (
              <div className="flex h-40 items-center justify-center bg-slate-50 text-[11px] text-slate-400">
                No media evidence attached
              </div>
            )}
            {complaint.photo && complaint.audio && (
              <div className="border-t border-line p-3 sm:p-4 bg-slate-50/70">
                <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <Volume2 size={14} className="text-brand-600" />
                  <span>Voice Note Attached</span>
                </div>
                <audio controls src={complaint.audio} className="w-full h-10 rounded-lg" />
              </div>
            )}
          </Panel>

          <Panel title="Complaint details" subtitle="As submitted by the citizen">
            <p className="text-[13px] leading-relaxed text-slate-600">{complaint.description}</p>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: "Category", value: category.short },
                { label: "Area", value: complaint.area },
                { label: "Severity factors", value: `${complaint.factors.severity}/100` },
                { label: "Confirmations", value: `${complaint.upvotes}` },
              ].map((item) => (
                <div key={item.label} className="rounded-lg bg-slate-50 px-2.5 py-2">
                  <p className="text-[9.5px] font-medium uppercase tracking-wide text-slate-400">
                    {item.label}
                  </p>
                  <p className="mt-0.5 truncate text-[11.5px] font-semibold text-slate-700">
                    {item.value}
                  </p>
                </div>
              ))}
            </div>
          </Panel>

          <Panel
            title="Executive summary & triage"
            subtitle={complaint.aiEdited ? `Adjusted by operations · ${complaint.aiEditedAt || "Today"}` : "Generated by NagarMitra triage engine"}
            action={
              <div className="flex items-center gap-1.5">
                {complaint.aiEdited ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700">
                    <Check size={10} /> Edited by Admin
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                    <CheckCircle2 size={11} className="text-emerald-600" /> System Verified
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setEditCategory(complaint.category);
                    setEditAiSummary(complaint.aiSummary);
                    setEditSeverity(complaint.factors.severity);
                    setIsEditAiOpen(true);
                  }}
                  className="focus-ring inline-flex items-center gap-1 rounded-lg border border-line bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-600 shadow-sm transition hover:border-brand-300 hover:text-brand-600"
                >
                  <Edit3 size={11} /> Edit Summary
                </button>
              </div>
            }
          >
            <p className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-[12.5px] leading-relaxed text-slate-700">
              {complaint.aiSummary}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center justify-between text-[10px] text-slate-400">
              <span>Category: <strong className="text-slate-600">{category.label}</strong></span>
              <span>Severity signal: <strong className="text-slate-600">{complaint.factors.severity}/100</strong></span>
            </div>
          </Panel>

          <Panel title="Location" subtitle={`${complaint.area} · illustrative map`} flush>
            <CityMap
              complaints={complaints.filter((item) => item.id === complaint.id)}
              selectedId={complaint.id}
              showLegend={false}
              className="h-[230px] rounded-none border-0"
            />
          </Panel>
        </div>

        <div className="space-y-4">
          <Panel title="Admin actions" subtitle="Updates the complaint record">
            {complaint.invalid && (
              <p className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[11px] leading-relaxed text-red-700">
                Marked invalid during verification. Changing the status reopens it.
              </p>
            )}
            <div className="mb-3 flex items-center justify-between rounded-xl border border-line bg-slate-50/70 px-3 py-2.5">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                  Current status
                </p>
                <p className="text-[12.5px] font-bold text-slate-800">
                  {complaint.timeline[currentIndex]?.label ?? "Submitted"}
                </p>
              </div>
              <StatusChip status={complaint.status} invalid={complaint.invalid} size="sm" />
            </div>

            <div className="space-y-2">
              {ACTIONS.map((action) => {
                const ActionIcon = action.icon;
                const isCurrent = complaint.status === action.status;
                const isPast =
                  ["submitted", "review", "progress", "resolved"].indexOf(action.status) <
                  currentIndex;
                return (
                  <button
                    key={action.status}
                    onClick={() => changeStatus(action.status)}
                    disabled={isCurrent || isPast}
                    className={cn(
                      "focus-ring flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition",
                      isCurrent
                        ? "border-brand-200 bg-brand-50/70"
                        : "border-line bg-white hover:border-brand-200 hover:bg-brand-50/40 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line disabled:hover:bg-white"
                    )}
                  >
                    <span
                      className={cn(
                        "rounded-lg p-1.5",
                        isCurrent ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-500"
                      )}
                    >
                      <ActionIcon size={13} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11.5px] font-semibold text-slate-800">
                        {action.label}
                      </span>
                      <span className="block text-[10px] leading-snug text-slate-400">
                        {action.description}
                      </span>
                    </span>
                    {isCurrent ? (
                      <span className="rounded-full bg-brand-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-brand-700">
                        Now
                      </span>
                    ) : isPast ? (
                      <CheckCircle2 size={14} className="text-accent-500" />
                    ) : null}
                  </button>
                );
              })}
            </div>

            {isResolving && complaint.status !== "resolved" && (
              <div className="mt-3 rounded-xl border border-brand-200 bg-brand-50/50 p-3">
                <label htmlFor="resolution-note" className="field-label">
                  What was done? (the reporter can see this)
                </label>
                <textarea
                  id="resolution-note"
                  value={resolution}
                  onChange={(event) => setResolution(event.target.value)}
                  rows={3}
                  autoFocus
                  placeholder="e.g. Pothole filled and road surface levelled on 12 March."
                  className="field resize-none text-[11.5px]"
                />
                <div className="mt-2 flex justify-end gap-2">
                  <Button size="sm" variant="outline" onClick={() => setIsResolving(false)}>
                    Cancel
                  </Button>
                  <Button size="sm" disabled={resolution.trim().length < 5} onClick={() => void resolve()}>
                    <CheckCircle2 size={13} /> Confirm resolved
                  </Button>
                </div>
              </div>
            )}

            {/* Authority Escalation status card or action button */}
            {complaint.escalatedTo ? (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-800">
                    <Building2 size={12} /> Dispatched to Authority
                  </span>
                  <span className="rounded-full bg-amber-200/80 px-2 py-0.5 text-[9px] font-bold text-amber-900">
                    {complaint.escalationSla || "Urgent 24hr"}
                  </span>
                </div>
                <p className="mt-1 text-xs font-bold text-amber-950">
                  Handle: {complaint.escalatedTo}
                </p>
                {complaint.escalationNote && (
                  <p className="mt-0.5 text-[11px] leading-relaxed text-amber-900">
                    "{complaint.escalationNote}"
                  </p>
                )}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAuthorityTag(AUTHORITY_BY_CATEGORY[complaint.category] ?? "");
                  setIsEscalateOpen(true);
                }}
                className="focus-ring mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50/90 py-2.5 text-xs font-bold text-amber-900 shadow-sm transition hover:bg-amber-100"
              >
                <Send size={13} /> Escalate to Authority Handle
              </button>
            )}

            <div className="mt-3 border-t border-line pt-3">
              <label htmlFor="internal-note" className="field-label">
                Internal note
              </label>
              <textarea
                id="internal-note"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                rows={2}
                placeholder="Add context for the field team…"
                className="field resize-none text-[11.5px]"
              />
              <Button
                size="sm"
                variant="outline"
                className="mt-2 w-full"
                disabled={note.trim().length === 0}
                onClick={async () => {
                  if (await save(() => addStaffNote(complaint.id, note.trim()))) setNote("");
                }}
              >
                <MessageSquare size={13} /> Save note
              </Button>
              {complaint.staffNotes?.length ? (
                <ul className="mt-3 space-y-2">
                  {complaint.staffNotes.map((item) => (
                    <li key={item.id} className="rounded-lg bg-slate-50 px-2.5 py-2">
                      <p className="whitespace-pre-wrap text-[11px] leading-relaxed text-slate-700">{item.text}</p>
                      <p className="mt-0.5 text-[9.5px] text-slate-400">
                        {item.author} · {formatDate(item.date)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="mt-2 text-[10px] text-slate-400">Notes are visible to municipal staff only.</p>
            </div>
          </Panel>

          <Panel title="Assignment" subtitle="Who is handling this, and by when">
            <form
              key={`${complaint.id}-${complaint.assignedDepartment}-${complaint.assignedOfficial}-${complaint.slaDue}`}
              onSubmit={(event) => void saveAssignment(event)}
              className="space-y-2.5"
            >
              <div>
                <label htmlFor="assign-department" className="field-label">
                  Department
                </label>
                <input
                  id="assign-department"
                  name="department"
                  defaultValue={complaint.assignedDepartment ?? ""}
                  maxLength={120}
                  placeholder="Roads & Public Works"
                  className="field text-[11.5px]"
                />
              </div>
              <div>
                <label htmlFor="assign-official" className="field-label">
                  Officer
                </label>
                <input
                  id="assign-official"
                  name="official"
                  defaultValue={complaint.assignedOfficial ?? ""}
                  maxLength={120}
                  placeholder="Name of the officer"
                  className="field text-[11.5px]"
                />
              </div>
              <div>
                <label htmlFor="assign-days" className="field-label">
                  Deadline (days from today)
                </label>
                <input
                  id="assign-days"
                  name="days"
                  type="number"
                  min={1}
                  max={90}
                  placeholder="3"
                  className="field text-[11.5px]"
                />
                {complaint.slaDue && (
                  <p className="mt-1 text-[10px] text-slate-500">Due {formatDate(complaint.slaDue.slice(0, 10))}</p>
                )}
              </div>
              <Button type="submit" size="sm" variant="outline" className="w-full">
                <Check size={13} /> Save assignment
              </Button>
            </form>
          </Panel>

          <PriorityScorePanel complaint={complaint} compact />

          <Panel
            title="Reporter"
            subtitle="Identity protected by the API"
            action={<Tag tone="teal">
              <ShieldCheck size={11} /> Protected
            </Tag>}
          >
            <div className="flex items-center gap-3">
              <Avatar name="Citizen" size="md" />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1 text-[12.5px] font-bold text-slate-800">
                  Verified citizen
                  <EyeOff size={11} className="text-slate-400" />
                </p>
                <p className="text-[10.5px] text-slate-400">
                  Name, phone and email are never returned to this console.
                </p>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-lg bg-slate-50 px-2.5 py-2">
                <p className="text-[9.5px] uppercase tracking-wide text-slate-400">Reports</p>
                <p className="text-[12px] font-bold text-slate-700">{complaint.reporter.reports}</p>
              </div>
              <div className="rounded-lg bg-slate-50 px-2.5 py-2">
                <p className="text-[9.5px] uppercase tracking-wide text-slate-400">Trust score</p>
                <p className="text-[12px] font-bold text-slate-700">{complaint.reporter.trust}%</p>
              </div>
            </div>
            <div className="mt-3 flex items-start gap-2 rounded-lg bg-slate-50 px-2.5 py-2">
              <ShieldCheck size={13} className="mt-0.5 shrink-0 text-accent-600" />
              <p className="text-[10px] leading-relaxed text-slate-500">
                Reporter privacy is enforced at the API response level, not by hiding fields in the UI.
              </p>
            </div>
            <div className="mt-2 flex items-center justify-between text-[10.5px] text-slate-400">
              <span className="inline-flex items-center gap-1">
                <ThumbsUp size={11} /> {complaint.upvotes} confirmations
              </span>
              <span>{complaint.reporter.reports} past reports</span>
            </div>
          </Panel>

          <Panel title="Status timeline" subtitle="Official resolution audit trail">
            <StatusTimeline complaint={complaint} />
          </Panel>
        </div>
      </div>

      {/* Escalate to Authority Modal */}
      {isEscalateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="escalate-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-lift">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
                  <Building2 size={16} />
                </span>
                <div>
                  <h3 id="escalate-modal-title" className="text-sm font-bold text-slate-900">
                    Public Authority Escalation
                  </h3>
                  <p className="text-[10.5px] text-slate-400">Dispatch issue to municipal agency</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEscalateOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Close dialog"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700">
                  Agency Handle *
                </label>
                <select
                  value={authorityTag}
                  onChange={(e) => setAuthorityTag(e.target.value)}
                  className="field mt-1 min-h-[40px] py-1.5 text-xs"
                >
                  <option value="" disabled>Choose an agency</option>
                  <option value="@GHMCRoads">@GHMCRoads · Roads, Potholes & Footpaths</option>
                  <option value="@WaterBoard">@WaterBoard · Water Supply & Leakages</option>
                  <option value="@CityDrainage">@CityDrainage · Drainage, Flooding & Culverts</option>
                  <option value="@CityElectricityDept">@CityElectricityDept · Power & Streetlights</option>
                  <option value="@GHMCSanitation">@GHMCSanitation · Solid Waste & Dumps</option>
                  <option value="@TrafficPolice">@TrafficPolice · Traffic Signals & Obstructions</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700">
                  Resolution SLA Target *
                </label>
                <select
                  value={escalationSla}
                  onChange={(e) => setEscalationSla(e.target.value)}
                  className="field mt-1 min-h-[40px] py-1.5 text-xs"
                >
                  <option value="Emergency 4hr">Emergency 4hr · Immediate Safety/Accident Risk</option>
                  <option value="Urgent 24hr">Urgent 24hr · High commuter impact or arterial road</option>
                  <option value="Standard 48hr">Standard 48hr · Routine municipal maintenance</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700">
                  Official Dispatch Instruction
                </label>
                <textarea
                  value={escalationNote}
                  onChange={(e) => setEscalationNote(e.target.value)}
                  rows={3}
                  placeholder="Specify ward supervisor instructions, crew requirements, or safety protocols..."
                  className="field mt-1 text-xs"
                />
                <p className="mt-1 text-[10px] text-slate-400">Visible to municipal staff only.</p>
              </div>

              <div className="rounded-xl bg-amber-50/70 p-3 text-[10.5px] leading-relaxed text-amber-800 border border-amber-200">
                🔒 Reporter personal contact info remains confidential and is not published on public boards.
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-line pt-3">
              <Button variant="outline" size="sm" onClick={() => setIsEscalateOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                className="bg-amber-600 hover:bg-amber-700 text-white"
                disabled={!authorityTag}
                onClick={async () => {
                  if (await save(() => escalateComplaint(complaint.id, authorityTag, escalationSla, escalationNote)))
                    setIsEscalateOpen(false);
                }}
              >
                <Send size={13} /> Confirm Escalation
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Executive Summary Modal */}
      {isEditAiOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-ai-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-line bg-white p-5 shadow-lift">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-blue-100 text-blue-700">
                  <Edit3 size={16} />
                </span>
                <div>
                  <h3 id="edit-ai-modal-title" className="text-sm font-bold text-slate-900">
                    Edit Executive Summary
                  </h3>
                  <p className="text-[10.5px] text-slate-400">Override category, summary & severity</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsEditAiOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                aria-label="Close dialog"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700">
                  Category *
                </label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value as CategoryId)}
                  className="field mt-1 min-h-[40px] py-1.5 text-xs"
                >
                  {CATEGORIES.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700">
                  Executive Summary *
                </label>
                <textarea
                  value={editAiSummary}
                  onChange={(e) => setEditAiSummary(e.target.value)}
                  rows={3}
                  className="field mt-1 text-xs"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-slate-700">
                    Severity Score: {editSeverity}/100
                  </label>
                  <span className="text-[10px] text-slate-400">Multi-factor signal</span>
                </div>
                <input
                  type="range"
                  min="20"
                  max="100"
                  step="1"
                  value={editSeverity}
                  onChange={(e) => setEditSeverity(Number(e.target.value))}
                  className="mt-2 w-full accent-brand-600"
                />
              </div>
            </div>

            <div className="mt-5 flex items-center justify-end gap-2 border-t border-line pt-3">
              <Button variant="outline" size="sm" onClick={() => setIsEditAiOpen(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={editAiSummary.trim().length < 5}
                onClick={async () => {
                  const saved = await save(() =>
                    updateComplaint(complaint.id, {
                      category: editCategory,
                      aiSummary: editAiSummary.trim(),
                      severity: editSeverity,
                    })
                  );
                  if (saved) setIsEditAiOpen(false);
                }}
              >
                <Check size={13} /> Save Changes
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
