import { useEffect, useState, type FormEvent } from "react";
import { Save, ShieldCheck } from "lucide-react";
import { Panel } from "@/components/admin/Panel";
import { OfficialRequests } from "@/components/admin/OfficialRequests";
import { Button } from "@/components/ui/Button";
import { Avatar } from "@/components/ui/Avatar";
import { Tag } from "@/components/ui/Badge";
import { api } from "@/lib/api";
import { useAuth } from "@/store/AuthContext";
import { useToast } from "@/store/ToastContext";

interface Settings {
  municipalityName: string;
  contactEmail: string;
  reviewTargetHours: number;
}

export default function AdminSettings() {
  const { toast } = useToast();
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const [settings, setSettings] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<{ settings: Settings }>("/api/admin/settings")
      .then((data) => setSettings(data.settings))
      .catch((error) =>
        toast({ title: "Could not load settings", description: error.message, variant: "error" })
      );
  }, [toast]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const data = await api<{ settings: Settings }>("/api/admin/settings", { method: "PATCH", body: settings });
      setSettings(data.settings);
      toast({ title: "Settings saved", variant: "success" });
    } catch (error) {
      toast({
        title: "Could not save settings",
        description: error instanceof Error ? error.message : "Please try again.",
        variant: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const change = (patch: Partial<Settings>) => setSettings((current) => current && { ...current, ...patch });

  return (
    <div className="space-y-4">
      <OfficialRequests />
      <div>
        <h2 className="text-lg font-extrabold sm:text-xl">Workspace settings</h2>
        <p className="mt-0.5 text-[12px] text-slate-500">
          {isAdmin ? "Details for your operations team." : "Only an administrator can change these."}
        </p>
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
        <Panel title="Operations" subtitle="Saved for all municipal staff">
          <form onSubmit={(event) => void save(event)} className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="municipality-name" className="field-label">
                Municipality name
              </label>
              <input
                id="municipality-name"
                value={settings?.municipalityName ?? ""}
                onChange={(event) => change({ municipalityName: event.target.value })}
                disabled={!settings || !isAdmin}
                maxLength={160}
                className="field text-[12.5px]"
              />
            </div>
            <div>
              <label htmlFor="contact-email" className="field-label">
                Operations contact email
              </label>
              <input
                id="contact-email"
                type="email"
                value={settings?.contactEmail ?? ""}
                onChange={(event) => change({ contactEmail: event.target.value })}
                disabled={!settings || !isAdmin}
                className="field text-[12.5px]"
              />
            </div>
            <div>
              <label htmlFor="review-hours" className="field-label">
                Review target (hours)
              </label>
              <input
                id="review-hours"
                type="number"
                min={1}
                max={720}
                value={settings?.reviewTargetHours ?? 48}
                onChange={(event) => change({ reviewTargetHours: Number(event.target.value) })}
                disabled={!settings || !isAdmin}
                className="field text-[12.5px]"
              />
              <p className="mt-1 text-[10px] text-slate-400">Shown on the dashboard.</p>
            </div>
            {isAdmin && (
              <div className="flex justify-end sm:col-span-2">
                <Button type="submit" disabled={!settings || saving}>
                  <Save size={15} /> {saving ? "Saving…" : "Save changes"}
                </Button>
              </div>
            )}
          </form>
        </Panel>

        <Panel title="Your account" subtitle="Signed in as">
          <div className="flex items-center gap-3">
            <Avatar name={user?.name ?? "Staff"} size="lg" />
            <div className="min-w-0">
              <p className="truncate text-[13px] font-bold text-slate-900">{user?.name}</p>
              <p className="text-[10.5px] text-slate-500">
                {isAdmin ? "Administrator" : user?.designation || "Municipal official"}
              </p>
              <p className="mt-0.5 truncate text-[10px] text-slate-400">{user?.email}</p>
            </div>
          </div>
          <div className="mt-3">
            <Tag tone="teal">
              <ShieldCheck size={10} /> {isAdmin ? "Admin" : "Approved official"}
            </Tag>
          </div>
        </Panel>
      </div>
    </div>
  );
}
