import { useId, useState } from "react";

/** One password field with its label and a show / hide eye. */
export default function PasswordInput({ label, value, onChange, autoComplete, disabled, invalid, describedBy, testId }: {
  label: string; value: string; onChange: (value: string) => void; autoComplete: "current-password" | "new-password"; disabled?: boolean; invalid?: boolean; describedBy?: string; testId?: string;
}) {
  const id = useId();
  const [show, setShow] = useState(false);
  return <div>
    <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-foreground-800">{label}</label>
    <div className="relative">
      <input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} disabled={disabled} aria-invalid={invalid || undefined} aria-describedby={describedBy} data-testid={testId}
        className="w-full rounded-md border border-background-300 bg-background-50 py-2.5 pl-3 pr-11 text-sm text-foreground-950 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40 disabled:cursor-not-allowed disabled:bg-background-100" />
      <button type="button" disabled={disabled} onClick={() => setShow((v) => !v)} aria-label={`${show ? "Hide" : "Show"} ${label.toLowerCase()}`} aria-pressed={show}
        className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-foreground-600 hover:bg-background-100 disabled:cursor-not-allowed disabled:opacity-50">
        <i className={show ? "ri-eye-off-line" : "ri-eye-line"} aria-hidden="true" /></button>
    </div>
  </div>;
}
