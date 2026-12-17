// API rotaları: sunucu (HTTP) ve tek oyunculu sürüm (tarayıcı içi) aynı tabloyu kullanır.
export function createRouter(defs) {
  const routes = defs.map(([method, pattern, handler, opts = {}]) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
    return { method, re, keys, handler, auth: opts.auth !== false };
  });
  return {
    find(method, pathname) {
      const r = routes.find((x) => x.method === method && x.re.test(pathname));
      if (!r) return null;
      const m = pathname.match(r.re);
      return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
    },
  };
}

// Giriş gerektiren rotalarda handler'a { user, params, body } gelir.
export function gameRoutes({ game, world, db }) {
  return [
    ['GET', '/api/start-regions', () => ({
      regions: db.all(`SELECT r.id, r.name, s.name AS state_name FROM regions r JOIN states s ON s.id = r.state_id
                       WHERE r.phase <= ? ORDER BY (r.a3 = 'TUR') DESC, s.name, r.name`, world.phase()),
    }), { auth: false }],
    ['GET', '/api/me', ({ user }) => game.me(user)],
    ['GET', '/api/world', () => game.world(), { auth: false }],
    ['GET', '/api/region/:id', ({ user, params }) => game.region(Number(params.id), user)],
    ['POST', '/api/work', ({ user, body }) => game.work(user, body)],
    ['POST', '/api/train', ({ user, body }) => game.train(user, body)],
    ['POST', '/api/energy-drink', ({ user }) => game.energyDrink(user)],
    ['POST', '/api/travel', ({ user, body }) => game.travel(user, body)],
    ['POST', '/api/factory', ({ user, body }) => game.buildFactory(user, body)],
    ['POST', '/api/factory/:id/upgrade', ({ user, params }) => game.upgradeFactory(user, { id: params.id })],
    ['POST', '/api/factory/:id/wage', ({ user, params, body }) => game.setWage(user, { id: params.id, wage: body.wage })],
    ['GET', '/api/wars', () => game.wars()],
    ['GET', '/api/war/:id', ({ params }) => game.war(Number(params.id))],
    ['POST', '/api/war/:id/fight', ({ user, params, body }) => game.fight(user, { ...body, warId: params.id })],
    ['POST', '/api/revolution', ({ user }) => game.revolution(user)],
    ['GET', '/api/states', () => game.listStates()],
    ['GET', '/api/state/:id', ({ user, params }) => game.stateInfo(Number(params.id), user)],
    ['POST', '/api/state/found', ({ user, body }) => game.foundState(user, body)],
    ['POST', '/api/state/war', ({ user, body }) => game.declareWar(user, body)],
    ['POST', '/api/state/tax', ({ user, body }) => game.setTax(user, body)],
    ['POST', '/api/state/defense', ({ user, body }) => game.upgradeDefense(user, body)],
    ['POST', '/api/state/candidate', ({ user }) => game.runForElection(user)],
    ['POST', '/api/state/vote', ({ user, body }) => game.vote(user, body)],
    ['GET', '/api/chat/:channel', ({ user, params }) => game.chatList(user, params.channel)],
    ['POST', '/api/chat', ({ user, body }) => game.chatPost(user, body)],
    ['GET', '/api/rank/:by', ({ params }) => game.ranking(params.by), { auth: false }],
    ['GET', '/api/events', ({ user }) => game.events(user)],
    ['GET', '/api/player/:id', ({ params }) => game.profile(Number(params.id))],
  ];
}
