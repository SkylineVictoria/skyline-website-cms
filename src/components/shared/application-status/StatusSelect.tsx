import type { ComponentProps } from "react";
import TakeActionMenu from "./TakeActionMenu";

/**
 * ONE-STATUS-CONTROL (owner 2026-12-18): the one application status dropdown, used on the Applications list, the application detail
 * and the Students page. It lists only what the status rules (application_status_transitions) allow this user from the current status,
 * and every choice opens that action's drawer (the same drawers as Take action); nothing changes until the drawer is saved. After a
 * save the drawer closes, every open screen reloads its data in place and a toast says what changed; on an error the drawer stays open
 * with the message.
 */
export function StatusSelect(props: Omit<ComponentProps<typeof TakeActionMenu>, "variant">) {
  return <TakeActionMenu {...props} variant="select" />;
}
