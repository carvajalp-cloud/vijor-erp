"use client";

import { Button, Checkbox, Field, Input } from "@vijor/ui";
import { useEffect, useState } from "react";

import { Turnstile } from "@/components/turnstile";
import { type ConnectionResult, runConnectionTest } from "@/lib/conn-test";
import { publicEnv } from "@/lib/env";
import { whatsappLink } from "@/lib/format";

const PROBLEMS: [string, string][] = [
  ["se_cae", "El internet se cae"],
  ["lento", "Las páginas tardan"],
  ["wifi_no_llega", "El wifi no llega a todo el local"],
  ["sin_respaldo", "Si se cae, no tenemos otro"],
  ["virus_o_robo", "Virus, robo de datos o claves"],
  ["correo", "Problemas con el correo"],
  ["sin_resenas", "Pocas reseñas en Google"],
  ["otro", "Otro"],
];

type Stage = "inicio" | "preguntas" | "prueba" | "factura" | "enviar" | "listo" | "whatsapp" | "vencido";
type Bill = { contentType: string; data: string };

const MAX_BILL = 1_500_000;
const big = "min-h-12 w-full justify-center";

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(typeof r.result === "string" ? (r.result.split(",")[1] ?? "") : "");
    r.onerror = () => reject(new Error("read"));
    r.readAsDataURL(blob);
  });
}

/** Phone photos are several MB: send a ≤ 1600 px JPEG (a PDF goes as is if it fits). */
async function shrink(file: File): Promise<Bill | null> {
  if (file.type === "application/pdf") return file.size <= MAX_BILL ? { contentType: file.type, data: await toBase64(file) } : null;
  const bmp = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.75));
  if (!blob || blob.size > MAX_BILL) return null;
  return { contentType: "image/jpeg", data: await toBase64(blob) };
}

/** Phase O3 — the self-diagnosis «desde la caja»: questions, the connection test, the bill photo, then send. */
export function Autodiagnostico() {
  const [link, setLink] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>("inicio");
  const [answers, setAnswers] = useState({ businessType: "", users: "", sites: "1", provider: "", monthlyAmount: "" });
  const [problems, setProblems] = useState<string[]>([]);
  const [contact, setContact] = useState({ name: "", company: "", phone: "", email: "", consent: false, website: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [conn, setConn] = useState<ConnectionResult | null>(null);
  const [testing, setTesting] = useState(false);
  const [pct, setPct] = useState(0);
  const [bill, setBill] = useState<Bill | null>(null);
  const [billNote, setBillNote] = useState("");
  const [token, setToken] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    const e = new URLSearchParams(window.location.search).get("e");
    if (e) setLink(e);
  }, []);

  const testOk = !!conn && !conn.error;

  function checkQuestions(): boolean {
    const next: Record<string, string> = {};
    if (answers.businessType.trim().length < 2) next["businessType"] = "Cuéntanos a qué se dedica tu negocio";
    const users = Number(answers.users);
    if (!Number.isInteger(users) || users < 1 || users > 500) next["users"] = "Indica cuántas personas usan internet";
    if (!link) {
      if (contact.name.trim().length < 2) next["name"] = "Indica tu nombre";
      if (!contact.phone.trim() && !contact.email.trim()) next["phone"] = "Indica un WhatsApp o un correo";
      if (!contact.consent) next["consent"] = "Necesitamos tu autorización para contactarte";
    }
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  async function runTest() {
    setTesting(true);
    setPct(0);
    const r = await runConnectionTest("/api/autodiagnostico", { onProgress: setPct });
    setConn(r);
    setTesting(false);
  }

  async function pickBill(file: File | undefined) {
    setBillNote("");
    if (!file) return;
    try {
      const b = await shrink(file);
      if (!b) setBillNote("La foto es muy pesada; prueba con otra.");
      setBill(b);
    } catch {
      setBillNote("No pudimos leer esa foto; prueba con otra.");
    }
  }

  async function send() {
    setSending(true);
    setErrors({});
    const users = Number(answers.users);
    const sites = Number(answers.sites);
    const amount = Number(answers.monthlyAmount);
    const body = {
      ...(link
        ? { link }
        : { contact: { kind: "contacto", consent: true, name: contact.name.trim(), company: contact.company.trim() || undefined, phone: contact.phone.trim() || undefined, email: contact.email.trim() || undefined, message: "Autodiagnóstico", website: contact.website } }),
      step: testOk ? "listo" : "prueba",
      answers: {
        businessType: answers.businessType.trim(),
        users,
        sites: Number.isInteger(sites) && sites >= 1 ? Math.min(sites, 50) : 1,
        problems,
        ...(answers.provider.trim() ? { provider: answers.provider.trim().slice(0, 80) } : {}),
        ...(Number.isFinite(amount) && amount > 0 ? { monthlyAmount: amount } : {}),
      },
      ...(conn ? { connection: conn } : {}),
      ...(bill ? { bill } : {}),
      turnstileToken: token ?? undefined,
    };
    const res = await fetch("/api/autodiagnostico", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    setSending(false);
    if (res?.ok) return setStage("listo");
    const problem = (await res?.json().catch(() => ({}))) as { detail?: string; fallback?: string; errors?: { path: string }[] } | undefined;
    if (!res || res.status === 503 || problem?.fallback === "whatsapp") return setStage("whatsapp");
    if (problem?.detail === "enlace_invalido") return setStage("vencido");
    if (problem?.errors?.some((e) => e.path === "turnstileToken")) return setErrors({ form: "No pudimos verificar que eres una persona; inténtalo de nuevo." });
    if (problem?.errors?.some((e) => e.path === "bill")) return setErrors({ form: "La foto de la factura no se pudo enviar; quítala o prueba con otra." });
    setErrors({ form: "Algo falló al enviar; inténtalo de nuevo." });
  }

  const wa = (text: string) => whatsappLink(publicEnv.whatsapp, text);
  const card = "space-y-5 rounded-xl border border-line bg-white p-5";

  if (stage === "listo")
    return (
      <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-5 text-green-900" data-testid="diag-done">
        ¡Listo! Con esto preparamos tu propuesta y te escribimos por WhatsApp.
      </p>
    );
  if (stage === "whatsapp" || stage === "vencido")
    return (
      <div role="status" className="space-y-4 rounded-xl border border-amber-200 bg-amber-50 p-5 text-amber-950" data-testid="diag-whatsapp">
        <p>{stage === "vencido" ? "Tu enlace venció. Escríbenos y te mandamos uno nuevo." : "No pudimos enviar tu autodiagnóstico. Escríbenos por WhatsApp y lo terminamos juntos."}</p>
        <a href={wa(`Hola, quiero terminar mi autodiagnóstico (${answers.businessType || "mi negocio"}).`)} className="inline-flex min-h-12 items-center rounded-lg bg-green-600 px-5 font-semibold text-white hover:bg-green-700">
          Escribir por WhatsApp
        </a>
      </div>
    );

  return (
    <div className={card} data-testid="diag">
      {stage === "inicio" ? (
        <>
          <p>Hazlo con tu celular dentro de tu local, conectado al wifi o al cable del negocio. Toma unos 3 minutos.</p>
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted">
            <li>Unas preguntas sobre tu negocio.</li>
            <li>Una prueba de tu conexión.</li>
            <li>Una foto de tu factura de internet (si la tienes).</li>
          </ol>
          <Button size="lg" className={big} onClick={() => setStage("preguntas")} data-testid="diag-start">Empezar</Button>
        </>
      ) : null}

      {stage === "preguntas" ? (
        <>
          <h2 className="text-lg font-bold">1. Tu negocio</h2>
          <Field label="¿A qué se dedica?" htmlFor="businessType" required error={errors["businessType"]}>
            <Input id="businessType" value={answers.businessType} maxLength={80} placeholder="Farmacia, restaurante, oficina…" onChange={(e) => setAnswers({ ...answers, businessType: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="¿Cuántas personas usan internet?" htmlFor="users" required error={errors["users"]}>
              <Input id="users" type="number" inputMode="numeric" min={1} max={500} value={answers.users} onChange={(e) => setAnswers({ ...answers, users: e.target.value })} />
            </Field>
            <Field label="¿Cuántos locales?" htmlFor="sites">
              <Input id="sites" type="number" inputMode="numeric" min={1} max={50} value={answers.sites} onChange={(e) => setAnswers({ ...answers, sites: e.target.value })} />
            </Field>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">¿Qué te pasa hoy? (marca los que apliquen)</legend>
            {PROBLEMS.map(([k, label]) => (
              <label key={k} className="flex min-h-12 items-center gap-3 rounded-lg border border-line px-3">
                <Checkbox checked={problems.includes(k)} onChange={(e) => setProblems(e.currentTarget.checked ? [...problems, k] : problems.filter((p) => p !== k))} />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Proveedor actual" htmlFor="provider">
              <Input id="provider" value={answers.provider} maxLength={80} onChange={(e) => setAnswers({ ...answers, provider: e.target.value })} />
            </Field>
            <Field label="¿Cuánto pagas al mes? (US$)" htmlFor="monthlyAmount">
              <Input id="monthlyAmount" type="number" inputMode="decimal" min={0} value={answers.monthlyAmount} onChange={(e) => setAnswers({ ...answers, monthlyAmount: e.target.value })} />
            </Field>
          </div>
          {!link ? (
            <>
              <h3 className="font-semibold">¿A quién le escribimos?</h3>
              <Field label="Tu nombre" htmlFor="name" required error={errors["name"]}>
                <Input id="name" autoComplete="name" value={contact.name} onChange={(e) => setContact({ ...contact, name: e.target.value })} />
              </Field>
              <Field label="Empresa" htmlFor="company">
                <Input id="company" autoComplete="organization" value={contact.company} onChange={(e) => setContact({ ...contact, company: e.target.value })} />
              </Field>
              <Field label="WhatsApp" htmlFor="phone" required error={errors["phone"]}>
                <Input id="phone" type="tel" inputMode="tel" autoComplete="tel" value={contact.phone} onChange={(e) => setContact({ ...contact, phone: e.target.value })} />
              </Field>
              <Field label="Correo" htmlFor="email">
                <Input id="email" type="email" autoComplete="email" value={contact.email} onChange={(e) => setContact({ ...contact, email: e.target.value })} />
              </Field>
              <div className="hidden" aria-hidden="true">
                <label htmlFor="website">Sitio web</label>
                <input id="website" type="text" tabIndex={-1} autoComplete="off" value={contact.website} onChange={(e) => setContact({ ...contact, website: e.target.value })} />
              </div>
              <label className="flex items-start gap-3 text-sm text-muted">
                <Checkbox checked={contact.consent} onChange={(e) => setContact({ ...contact, consent: e.currentTarget.checked })} />
                <span>Autorizo a Vijor Networks a contactarme sobre este diagnóstico. <a href="/privacidad" className="text-brand underline">Privacidad</a>.</span>
              </label>
              {errors["consent"] ? <p className="text-sm text-red-600" role="alert">{errors["consent"]}</p> : null}
            </>
          ) : null}
          <Button size="lg" className={big} onClick={() => checkQuestions() && setStage("prueba")} data-testid="diag-next-1">Seguir</Button>
        </>
      ) : null}

      {stage === "prueba" ? (
        <>
          <h2 className="text-lg font-bold">2. Prueba de tu conexión</h2>
          <p className="text-sm text-muted">Quédate cerca del módem y no cierres esta página. Tarda menos de un minuto.</p>
          {testing ? (
            <div className="h-3 w-full overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-brand transition-all" style={{ width: `${pct}%` }} />
            </div>
          ) : null}
          {!testing && !conn ? <Button size="lg" className={big} onClick={() => void runTest()} data-testid="diag-test">Iniciar prueba</Button> : null}
          {!testing && testOk ? (
            <>
              <p className="font-semibold text-green-700" role="status">Prueba lista ✓</p>
              <Button size="lg" className={big} onClick={() => setStage("factura")} data-testid="diag-next-2">Seguir</Button>
            </>
          ) : null}
          {!testing && conn && !testOk ? (
            <>
              <p className="text-amber-800" role="status">No pudimos terminar la prueba. Revisa que estés conectado al internet del local.</p>
              <Button size="lg" className={big} onClick={() => void runTest()}>Reintentar</Button>
              <Button size="lg" variant="ghost" className={big} onClick={() => setStage("factura")}>Seguir sin la prueba</Button>
            </>
          ) : null}
        </>
      ) : null}

      {stage === "factura" ? (
        <>
          <h2 className="text-lg font-bold">3. Tu factura de internet</h2>
          <p className="text-sm text-muted">Una foto donde se vea el plan y el monto. Nos ayuda a proponerte algo que te convenga.</p>
          <input type="file" accept="image/*,application/pdf" className="block w-full text-sm" onChange={(e) => void pickBill(e.target.files?.[0])} data-testid="diag-bill" />
          {bill ? <p className="text-sm text-green-700">Foto lista ✓</p> : null}
          {billNote ? <p className="text-sm text-red-600" role="alert">{billNote}</p> : null}
          <Button size="lg" className={big} onClick={() => setStage("enviar")} data-testid="diag-next-3">{bill ? "Seguir" : "Seguir sin foto"}</Button>
        </>
      ) : null}

      {stage === "enviar" ? (
        <>
          <h2 className="text-lg font-bold">4. Enviar</h2>
          <Turnstile onToken={setToken} />
          {errors["form"] ? <p className="text-sm text-red-600" role="alert">{errors["form"]}</p> : null}
          <Button size="lg" className={big} disabled={sending} onClick={() => void send()} data-testid="diag-send">{sending ? "Enviando…" : "Enviar autodiagnóstico"}</Button>
        </>
      ) : null}
    </div>
  );
}
