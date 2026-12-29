import { WorkerEntrypoint } from 'cloudflare:workers';
import { createApp } from './app.js';
import { obrabotvane } from './obrabotvane.js';
import { GraphStore } from './store.js';

let handler;
// Нощната проверка в Административния регистър е отделно от напомнянията (виж [triggers]).
const IISDA_CRON = '30 4 * * *';

// Само за id.buladmin.eu, през вътрешна връзка между двата Worker-а. По интернет няма адрес, който да води тук.
export class LichniDanni extends WorkerEntrypoint {
  obrabotvane(chovek) { return obrabotvane(new GraphStore(this.env), chovek); }
}

export default {
  fetch(request, env, ctx) {
    // Инстанцията се преизползва между заявките, за да се кешира токенът за Graph.
    handler ??= createApp({ env, store: new GraphStore(env) });
    return handler(request, ctx);
  },
  // Напомнянията по график: виж [triggers] в wrangler.toml.
  scheduled(event, env, ctx) {
    handler ??= createApp({ env, store: new GraphStore(env) });
    const job = event.cron === IISDA_CRON ? handler.iisdaDaily() : handler.daily();
    ctx.waitUntil(job.then((summary) => console.log(event.cron === IISDA_CRON ? 'iisda' : 'daily', JSON.stringify(summary))));
  },
};
