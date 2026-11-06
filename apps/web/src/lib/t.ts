import messages from "../../messages/es-PA.json";

/** Every text a visitor reads lives in messages/es-PA.json (CLAUDE.md). Components import `t`, never literals. */
export const t = messages;
export type Messages = typeof messages;
