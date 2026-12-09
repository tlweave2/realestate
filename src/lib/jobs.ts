// Tiny in-process job runner so a long county sync can start from a button and keep going
// after the page returns. One job of each kind at a time; state lives until the server restarts.
type Job = { running: boolean; startedAt?: Date; finishedAt?: Date; log: string[]; error?: string };
const g = globalThis as unknown as { jobs?: Map<string, Job> };
const jobs = (g.jobs ??= new Map());

export const jobState = (name: string): Job => jobs.get(name) ?? { running: false, log: [] };

export function startJob(name: string, run: (log: (m: string) => void) => Promise<void>) {
  if (jobState(name).running) return false;
  const job: Job = { running: true, startedAt: new Date(), log: [] };
  jobs.set(name, job);
  const log = (m: string) => { job.log.push(m); if (job.log.length > 40) job.log.shift(); };
  run(log).catch((e) => { job.error = (e as Error).message; }).finally(() => { job.running = false; job.finishedAt = new Date(); });
  return true;
}
