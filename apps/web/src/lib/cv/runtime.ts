import 'server-only';

import { env } from '../env';
import { sendPushToUser } from '../push';
import { createCvQueue, cvNotification, cvQuestionNotification, type CvQueue } from './jobs';
import { cvJobStore } from './store';
import { createWorkerClient, createWorkerLock, type CvWorker, type WorkerLock } from './worker';

/**
 * Cliente del worker, candado y cola: uno por proceso. Van en `globalThis`
 * porque `instrumentation.ts` y las rutas pueden cargar copias distintas de
 * este módulo, y la cola y el candado tienen que ser los mismos para todos.
 */
interface CvRuntime {
  worker: CvWorker;
  lock: WorkerLock;
  queue: CvQueue;
}

const KEY = Symbol.for('avyra.cv.runtime');

export function cvRuntime(): CvRuntime {
  const holder = globalThis as unknown as Record<symbol, CvRuntime | undefined>;
  const existing = holder[KEY];
  if (existing) return existing;
  const worker = createWorkerClient(env.CV_WORKER_URL);
  const lock = createWorkerLock();
  const queue = createCvQueue({
    store: cvJobStore,
    worker,
    lock,
    notify: (job, outcome) => sendPushToUser(job.userId, cvNotification(job, outcome)),
    notifyQuestion: (job, outcome) => sendPushToUser(job.userId, cvQuestionNotification(job, outcome)),
    log: (message) => console.log(message),
  });
  const runtime = { worker, lock, queue };
  holder[KEY] = runtime;
  return runtime;
}

/** Despierta la cola sin esperar a que termine (la petición contesta enseguida). */
export function kickCvQueue(): void {
  void cvRuntime().queue.kick();
}
