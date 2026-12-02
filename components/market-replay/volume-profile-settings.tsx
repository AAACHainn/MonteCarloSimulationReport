"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { copy } from "@/lib/i18n";
import { profileSessionSchema, VOLUME_PROFILE_SESSIONS, type VolumeProfilePreferences } from "@/lib/market-replay/volume-profile";
import { readVolumeProfileStyle, VolumeProfileStyleFields } from "./volume-profile-style-fields";

const t = copy.marketReplay.volumeProfile;
const timeText = (minute: number) => [Math.floor(minute / 60), minute % 60].map((value) => String(value).padStart(2, "0")).join(":");
const timeValue = (value: string) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
};

export function VolumeProfileSettings({ value, onChange }: { value: VolumeProfilePreferences; onChange: (value: VolumeProfilePreferences) => void }) {
  const id = useId();
  const [fields, setFields] = useState(() => Object.fromEntries(VOLUME_PROFILE_SESSIONS.map((name) =>
    [name, { start: timeText(value[name].start), end: timeText(value[name].end), timeZone: value[name].timeZone, enabled: value[name].enabled }])) as
      Record<(typeof VOLUME_PROFILE_SESSIONS)[number], { start: string; end: string; timeZone: string; enabled: boolean }>);
  const [validate, setValidate] = useState(false);
  const [styleError, setStyleError] = useState(false);
  const sessions = VOLUME_PROFILE_SESSIONS.map((name) => {
    const field = fields[name];
    return profileSessionSchema.safeParse({ ...field, timeZone: field.timeZone.trim(), start: timeValue(field.start), end: timeValue(field.end) });
  });
  return <form className="space-y-4" noValidate onSubmit={(event) => {
    event.preventDefault();
    setValidate(true);
    const [us, asia, europe] = sessions;
    const style = readVolumeProfileStyle(event.currentTarget, value.style);
    setStyleError(!style.success);
    if (us.success && asia.success && europe.success && style.success) {
      onChange({ ...value, us: us.data, asia: asia.data, europe: europe.data, style: style.data });
      setValidate(false);
    }
  }}>
    <p className="text-xs text-muted-foreground">{t.timeZoneHint}</p>
    {VOLUME_PROFILE_SESSIONS.map((name, index) => {
      const field = fields[name];
      const error = validate && !sessions[index].success;
      const errorId = `${id}-${name}-error`;
      const update = (patch: Partial<typeof field>) => setFields((current) => ({ ...current, [name]: { ...current[name], ...patch } }));
      return <fieldset key={name} className="rounded-md border p-3">
        <legend className="px-1 text-sm font-medium">{t[name]}</legend>
        <Label className="mb-3 flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary focus-visible:ring-2 focus-visible:ring-ring"
            checked={field.enabled} onChange={(event) => update({ enabled: event.target.checked })} />
          {copy.marketReplay.emaOn}
        </Label>
        <div className="grid gap-3 sm:grid-cols-[1fr_1fr_2fr]">
          {(["start", "end", "timeZone"] as const).map((fieldName) => <div key={fieldName} className="space-y-1">
            <Label htmlFor={`${id}-${name}-${fieldName}`}>{t[fieldName]}</Label>
            <Input id={`${id}-${name}-${fieldName}`} type={fieldName === "timeZone" ? "text" : "time"}
              value={field[fieldName]} onChange={(event) => update({ [fieldName]: event.target.value })}
              aria-invalid={error || undefined} aria-describedby={error ? errorId : undefined} />
          </div>)}
        </div>
        {error && <p id={errorId} role="alert" className="mt-2 text-xs text-destructive">{t.invalidHours}</p>}
      </fieldset>;
    })}
    <VolumeProfileStyleFields style={value.style} error={styleError} />
    <div className="flex justify-end border-t pt-4"><Button type="submit">{t.apply}</Button></div>
  </form>;
}
