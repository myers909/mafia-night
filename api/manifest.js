// The home-screen app for a play-apart game: opens straight back into that game and your seat.
export default function handler(req, res) {
  const q = req.query || {}, g = String(q.g || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8);
  const seat = String(q.s || '').replace(/\D/g, '').slice(0, 4), who = String(q.n || '').replace(/[<>{}"\\]/g, '').slice(0, 24);
  const start = g ? `/?remote=${g}` + (seat.length === 4 && who ? `&seat=${seat}&who=${encodeURIComponent(who)}` : '') : '/';
  res.setHeader('Content-Type', 'application/manifest+json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify({
    name: 'Mafia Night', short_name: 'Mafia Night', description: 'A narrated Mafia party game.',
    id: g ? '/?remote=' + g : '/', start_url: start, scope: '/', display: 'standalone', orientation: 'any',
    background_color: '#0e0b0c', theme_color: '#0e0b0c',
    icons: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }]
  }));
}
