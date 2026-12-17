import { redirect } from "next/navigation";

/** Pablo 17-12: prices and carriers live in the catalogue. */
export default function Moved() {
  redirect("/catalogo");
}
