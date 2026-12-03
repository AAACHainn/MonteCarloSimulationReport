"use client";

import { useId, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copy } from "@/lib/i18n";
import { profileSessionSchema, VOLUME_PROFILE_SESSIONS, type VolumeProfilePreferences,
  type VolumeProfileSessionName } from "@/lib/market-replay/volume-profile";
import { cn } from "@/lib/utils";
import { readVolumeProfileStyle, VolumeProfileStyleFields } from "./volume-profile-style-fields";

const t = copy.marketReplay.volumeProfile;
const timeText = (minute: number) => [Math.floor(minute / 60), minute % 60].map((value) => String(value).padStart(2, "0")).join(":");
const timeValue = (value: string) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};

export function VolumeProfileSettings({ value, onChange }: { value: VolumeProfilePreferences; onChange: (value: VolumeProfilePreferences) => void }) {
  const id = useId();
  const [active, setActive] = useState<VolumeProfileSessionName>("us");
  const [errors, setErrors] = useState<Partial<Record<VolumeProfileSessionName, { hours: boolean; style: boolean }>>>({});
  const forms = useRef<Partial<Record<VolumeProfileSessionName, HTMLFormElement | null>>>({});
  const tabs = useRef<Partial<Record<VolumeProfileSessionName, HTMLButtonElement | null>>>({});
  const bodyRef = useRef<HTMLDivElement>(null);

  function selectTab(name: VolumeProfileSessionName) {
    setActive(name);
    if (name !== active && bodyRef.current) bodyRef.current.scrollTop = 0;
  }

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = { ...value };
    const invalid: typeof errors = {};
    for (const name of VOLUME_PROFILE_SESSIONS) {
      const form = forms.current[name];
      if (!form) return;
      const data = new FormData(form);
      const hours = profileSessionSchema.safeParse({
        start: timeValue(String(data.get("start") ?? "")), end: timeValue(String(data.get("end") ?? "")),
        timeZone: String(data.get("timeZone") ?? "").trim(), enabled: data.has("enabled"),
      });
      const style = readVolumeProfileStyle(form, value[name].style, data);
      if (hours.success && style.success) next[name] = { ...hours.data, style: style.data };
      else invalid[name] = { hours: !hours.success, style: !style.success };
    }
    setErrors(invalid);
    const firstInvalid = VOLUME_PROFILE_SESSIONS.find((name) => invalid[name]);
    if (firstInvalid) {
      selectTab(firstInvalid);
      tabs.current[firstInvalid]?.focus();
    } else onChange(next);
  }

  return <div className="flex min-h-0 flex-1 flex-col">
    <div role="tablist" aria-label={t.sessionHours} className="flex shrink-0 gap-1 border-b px-4 py-2 sm:px-5">
      {VOLUME_PROFILE_SESSIONS.map((name, index) => <Button key={name} type="button" variant="ghost" size="sm" role="tab"
        id={`${id}-${name}-tab`} aria-controls={`${id}-${name}-panel`} aria-selected={name === active} tabIndex={name === active ? 0 : -1}
        ref={element => { tabs.current[name] = element; }}
        className={cn(name === active && "bg-blue-50 text-blue-700 hover:bg-blue-50 hover:text-blue-700 dark:bg-info-background dark:text-link dark:hover:bg-info-background dark:hover:text-link")}
        onClick={() => selectTab(name)} onKeyDown={(event) => {
          const last = VOLUME_PROFILE_SESSIONS.length - 1;
          let nextIndex: number;
          switch (event.key) {
            case "ArrowLeft": nextIndex = index === 0 ? last : index - 1; break;
            case "ArrowRight": nextIndex = index === last ? 0 : index + 1; break;
            case "Home": nextIndex = 0; break;
            case "End": nextIndex = last; break;
            default: return;
          }
          event.preventDefault();
          const next = VOLUME_PROFILE_SESSIONS[nextIndex];
          selectTab(next);
          tabs.current[next]?.focus();
        }}>{t[name]}</Button>)}
    </div>
    <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto p-4 sm:px-5">
      {VOLUME_PROFILE_SESSIONS.map((name) => {
        const session = value[name];
        const error = errors[name];
        const prefix = `${id}-${name}`;
        const hintId = `${prefix}-timezone-hint`;
        const errorId = `${prefix}-error`;
        return <div key={name} role="tabpanel" id={`${prefix}-panel`} aria-labelledby={`${prefix}-tab`} hidden={active !== name}>
          <form id={`${prefix}-form`} ref={element => { forms.current[name] = element; }} className="space-y-3" noValidate onSubmit={apply}>
            <section aria-labelledby={`${prefix}-hours`} className="space-y-2 border-b pb-3">
              <div className="flex items-center justify-between gap-3">
                <h3 id={`${prefix}-hours`} className="text-sm font-semibold text-foreground">{t.sessionHours}</h3>
                <Label className="flex min-h-10 cursor-pointer items-center gap-2">
                  <input name="enabled" type="checkbox" defaultChecked={session.enabled} className="h-4 w-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring" />
                  {t.enableSession}
                </Label>
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_2fr]">
                {(["start", "end", "timeZone"] as const).map((field) => <div key={field} className="min-w-0 space-y-1">
                  <Label htmlFor={`${prefix}-${field}`}>{t[field]}</Label>
                  <Input id={`${prefix}-${field}`} name={field} type={field === "timeZone" ? "text" : "time"}
                    defaultValue={field === "timeZone" ? session.timeZone : timeText(session[field])}
                    aria-invalid={error?.hours || undefined}
                    aria-describedby={[field === "timeZone" ? hintId : undefined, error?.hours ? errorId : undefined].filter(Boolean).join(" ") || undefined} />
                  {field === "timeZone" && <p id={hintId} className="text-xs text-muted-foreground">{t.timeZoneHint}</p>}
                </div>)}
              </div>
              {error?.hours && <p id={errorId} role="alert" className="text-xs text-destructive">{t.invalidHours}</p>}
            </section>
            <VolumeProfileStyleFields style={session.style} error={error?.style} />
          </form>
        </div>;
      })}
    </div>
    <div className="flex shrink-0 justify-end gap-2 border-t px-4 py-3 sm:px-5">
      <Button type="submit" form={`${id}-${active}-form`}>{t.apply}</Button>
    </div>
  </div>;
}
