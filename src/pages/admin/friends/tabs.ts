export type FriendTab = "friends" | "credits" | "settings";
/** `boardLabel` is the name inside the Student board's sub-menu, which has its own Settings. */
export const FRIEND_TABS: { id: FriendTab; label: string; boardLabel: string; icon: string }[] = [
  { id: "friends", label: "Friends", boardLabel: "Friends", icon: "ri-group-line" },
  { id: "credits", label: "Credits", boardLabel: "Friend credits", icon: "ri-coupon-3-line" },
  { id: "settings", label: "Settings", boardLabel: "Friend settings", icon: "ri-settings-3-line" },
];
