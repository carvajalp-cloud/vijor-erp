import { ActionForm } from "@/components/action-form";
import { Panel } from "@/components/ui";
import { runJobAction } from "@/lib/actions";

const MANUAL_JOBS = [
  { job: "preventive-visits", label: "Agendar preventivas", hint: "Visitas preventivas del mes en curso." },
  { job: "sweep", label: "Revisar SLA", hint: "Escalamientos e incumplimientos de los tickets abiertos." },
] as const;

/**
 * Admin buttons of the help desk (moved from the retired /monitoreo page in Phase 8): mesa's scheduled jobs run on
 * their own; these run them now.
 */
export function MesaJobsPanel() {
  return (
    <Panel title="Procesos" testId="mesa-jobs" className="mb-4">
      <p className="mt-1 text-xs text-muted">Corren solos según su horario; aquí se ejecutan a mano (solo administración).</p>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">
        {MANUAL_JOBS.map((j) => (
          <ActionForm key={j.job} action={runJobAction} submitLabel={j.label} variant="secondary" className="rounded-lg border border-line p-3">
            <input type="hidden" name="job" value={j.job} />
            <p className="text-sm text-muted">{j.hint}</p>
          </ActionForm>
        ))}
      </div>
    </Panel>
  );
}
