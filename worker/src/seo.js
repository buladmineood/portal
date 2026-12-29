// Страници за търсачките: /uslugi/<категория>/<услуга> и /uslugi/<категория> са същото приложение като началната страница,
// но със заглавие, описание, canonical, Open Graph, структурирани данни (schema.org) и основния текст още в HTML.
// /sitemap.xml се изгражда от каталога, така че нова или скрита услуга се отразява веднага.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const eur = (cents) => `${(cents / 100).toFixed(2).replace('.', ',')} €`;
const short = (text, max = 160) => {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : t;
};
const SHELL_MS = 5 * 60 * 1000;

export function createSeo({ env, services, fetchShell, now }) {
  const origin = env.PORTAL_ORIGIN;
  let shell = null;

  async function template() {
    if (shell && now().getTime() - shell.at < SHELL_MS) return shell.html;
    const html = await fetchShell();
    shell = { at: now().getTime(), html };
    return html;
  }

  function find(catalog, info, catSlug, svcSlug) {
    const category = catalog.find((c) => c.slug === catSlug);
    if (!category) return {};
    if (!svcSlug) return { category };
    const name = category.services.find((n) => info[n]?.slug === svcSlug);
    return { category, name, service: name ? info[name] : null };
  }

  function render(html, { title, description, canonical, robots, jsonLd, body }) {
    let out = html
      .replace(/<title>[\s\S]*?<\/title>/, `<title>${esc(title)}</title>`)
      .replace(/<meta name="description"[^>]*>\s*/g, '')
      .replace(/<meta name="robots"[^>]*>\s*/g, '')
      .replace(/<link rel="canonical"[^>]*>\s*/g, '')
      .replace(/<meta property="og:[^>]*>\s*/g, '');
    const head = [
      `<meta name="description" content="${esc(description)}">`,
      robots ? `<meta name="robots" content="${robots}">` : '',
      canonical ? `<link rel="canonical" href="${esc(canonical)}">` : '',
      `<meta property="og:type" content="website">`,
      `<meta property="og:site_name" content="Портал БУЛАДМИН">`,
      `<meta property="og:title" content="${esc(title)}">`,
      `<meta property="og:description" content="${esc(description)}">`,
      canonical ? `<meta property="og:url" content="${esc(canonical)}">` : '',
      `<meta property="og:locale" content="bg_BG">`,
      jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>` : '',
    ].filter(Boolean).join('\n');
    out = out.replace('</head>', `${head}\n</head>`);
    return body ? out.replace('<!--seo-->', body) : out;
  }

  const page = (html, status) => new Response(html, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300', 'x-content-type-options': 'nosniff' },
  });

  async function servicePage(path) {
    const [, catSlug, svcSlug] = path.split('/').filter(Boolean);
    const { catalog, info } = await services.catalog();
    const html = await template();
    const { category, name, service } = find(catalog, info, catSlug, svcSlug);
    if (!category || (svcSlug && !service)) {
      return page(render(html, { title: 'Няма такава услуга | Портал БУЛАДМИН', description: 'Страницата не е намерена.', robots: 'noindex' }), 404);
    }
    if (!svcSlug) {
      const url = `${origin}/uslugi/${category.slug}`;
      const visible = category.services.filter((n) => info[n]?.availability !== 'Не се предлага');
      const description = category.seoDescription || short(category.description || `${category.label}: ${visible.slice(0, 6).join(', ')}. Заявете онлайн, следете заявката в портала.`);
      return page(render(html, {
        title: category.seoTitle || `${category.label} – услуги онлайн | БУЛАДМИН`,
        description, canonical: url,
        jsonLd: {
          '@context': 'https://schema.org', '@type': 'CollectionPage', name: category.label, url, description,
          hasPart: visible.map((n) => ({ '@type': 'Service', name: n, url: `${url}/${info[n].slug}` })),
        },
        body: `<main class="wrap seo-pre"><h1>${esc(category.label)}</h1>${category.description ? `<p>${esc(category.description)}</p>` : ''}<ul>${visible.map((n) => `<li><a href="/uslugi/${category.slug}/${info[n].slug}">${esc(n)}</a></li>`).join('')}</ul></main>`,
      }), 200);
    }
    const url = `${origin}/uslugi/${category.slug}/${service.slug}`;
    const gone = service.availability === 'Не се предлага';
    const description = service.seoDescription || short(service.description || service.outcome || `${name} – заявете онлайн в портала на БУЛАДМИН.`);
    const offers = service.feeCents !== null && service.feeCents !== undefined
      ? { '@type': 'Offer', price: (service.feeCents / 100).toFixed(2), priceCurrency: 'EUR', availability: service.availability ? 'https://schema.org/OutOfStock' : 'https://schema.org/InStock', url }
      : undefined;
    const prices = [
      service.feeCents !== null && service.feeCents !== undefined ? `<li>Цена на БУЛАДМИН: от ${eur(service.feeCents)}</li>` : '<li>Цена на БУЛАДМИН: по оферта</li>',
      service.stateFeeCents === 0 ? '<li>Държавна такса: не се дължи</li>' : service.stateFeeCents ? `<li>Държавна такса: ${eur(service.stateFeeCents)}</li>` : '',
      service.legalDays ? `<li>Срок в институцията: до ${service.legalDays} ${service.legalDays === 1 ? 'ден' : 'дни'}</li>` : '',
    ].join('');
    return page(render(html, {
      title: service.seoTitle || `${name} – ${category.label} | БУЛАДМИН`,
      description,
      canonical: gone ? '' : url,
      robots: gone ? 'noindex' : '',
      jsonLd: gone ? null : {
        '@context': 'https://schema.org',
        '@type': 'Service',
        name, description, url, serviceType: category.label, areaServed: { '@type': 'Country', name: 'България' },
        provider: { '@type': 'Organization', name: 'БУЛАДМИН', url: 'https://buladmin.eu' },
        ...(offers ? { offers } : {}),
        breadcrumb: undefined,
      },
      body: `<main class="wrap seo-pre"><p><a href="/">Услуги</a> / <a href="/uslugi/${category.slug}">${esc(category.label)}</a></p><h1>${esc(name)}</h1>${gone ? '<p>Услугата вече не се предлага.</p>' : ''}${service.description ? `<p>${esc(service.description)}</p>` : ''}${service.outcome ? `<p>${esc(service.outcome)}</p>` : ''}<ul>${prices}</ul></main>`,
    }), gone ? 410 : 200);
  }

  async function sitemap() {
    const { catalog, info } = await services.catalog();
    const urls = [`${origin}/`];
    for (const c of catalog) {
      const visible = c.services.filter((n) => info[n]?.availability !== 'Не се предлага');
      if (!visible.length) continue;
      urls.push(`${origin}/uslugi/${c.slug}`);
      for (const n of visible) urls.push(`${origin}/uslugi/${c.slug}/${info[n].slug}`);
    }
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${esc(u)}</loc></url>`).join('\n')}\n</urlset>\n`;
    return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8', 'cache-control': 'public, max-age=600' } });
  }

  return {
    route(request, path) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return null;
      if (path === '/sitemap.xml') return sitemap();
      if (path === '/uslugi' || path === '/uslugi/') return Response.redirect(`${origin}/`, 301);
      if (/^\/uslugi\/[a-z0-9-]{1,80}(\/[a-z0-9-]{1,80})?\/?$/.test(path)) return servicePage(path);
      return null;
    },
  };
}
