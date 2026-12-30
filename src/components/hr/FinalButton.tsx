import { useRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Button } from "@/pages/admin/components/ui";

// NEXT-NEVER-SAVES (owner 2026-12-30): the button that saves or sends at the end of steps. It never stands where Next stood, and it works only for a press that starts on it:
// never for the second or third click of a quick repeat on Next, and never for a key that is held down. No waiting time: a slow computer changes nothing.
// rule-policy: technical next-never-saves 2026-12-30 owner (HR-JOB-FORM-TIDY): how a press is read on the screen; no configurable value.

type Props = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "type"> & { onPress: () => void; icon?: string; size?: "sm" | "md"; /** Only the button itself, with its own look. */ plain?: boolean };
export default function FinalButton({ onPress, plain, icon, size, ...rest }: Props) {
  const began = useRef(false), held = useRef(false);
  const press = {
    onPointerDown: () => { began.current = true; },
    onPointerCancel: () => { began.current = false; },
    onKeyDown: (e: React.KeyboardEvent) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      // a held key repeats: it was pressed somewhere else, or it has done its work here
      if (e.repeat) { e.preventDefault(); held.current = !began.current; return; }
      held.current = false; began.current = true;
    },
    onKeyUp: (e: React.KeyboardEvent) => { if (e.key === " " && !began.current) e.preventDefault(); held.current = false; },
    onBlur: () => { began.current = false; held.current = false; },
    onClick: (e: React.MouseEvent) => {
      const own = began.current, repeat = e.detail > 1; began.current = false;
      // a screen reader presses without a pointer or a key (detail 0)
      if (repeat || held.current || (!own && e.detail !== 0)) return;
      onPress();
    },
  };
  return plain ? <button type="button" {...rest} {...press} /> : <Button size={size} icon={icon} {...rest} {...press} />;
}

/** The buttons under the last step: Save (or Send) apart on the left (on a phone above the others), the others where they were, and the place of Next empty. */
export function LastStepButtons({ final, next = "Next", children }: { final: ReactNode; /** The words of the button that stood there. */ next?: string; children?: ReactNode }) {
  return <><span className="mr-auto flex max-sm:w-full max-sm:pb-3">{final}</span>{children}<Button className="invisible" aria-hidden="true" tabIndex={-1} disabled data-testid="next-place">{next}</Button></>;
}
