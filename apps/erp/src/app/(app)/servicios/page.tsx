import { redirect } from "next/navigation";

/** Pablo 17-12: the services proposals are a tab of «Propuestas». */
export default function Moved() {
  redirect("/propuestas");
}
