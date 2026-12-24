const $ = id => document.getElementById(id);
let live, wait = 500;
function show(m) {
  const li = document.createElement('li'), b = document.createElement('b'); b.textContent = m.author; li.append(b, ' ' + m.body);
  if (m.photo) { const i = document.createElement('img'); i.src = '/photos/' + m.photo; i.alt = 'Photo from ' + m.author; li.append(i); }
  $('list').append(li); li.scrollIntoView();
}
function join() { // comes back by itself after a lost connection
  live = new WebSocket(location.origin.replace('http', 'ws') + '/live');
  live.onopen = () => { $('state').textContent = 'Connected'; wait = 500; };
  live.onmessage = e => show(JSON.parse(e.data));
  live.onclose = () => { $('state').textContent = 'Connecting again…'; setTimeout(join, wait = Math.min(wait * 2, 15000)); };
}
$('say').onsubmit = e => { e.preventDefault(); const t = $('text'); if (t.value.trim() && live.readyState === 1) { live.send(t.value); t.value = ''; } };
$('photo').onchange = async e => {
  const f = new FormData(); f.append('photo', e.target.files[0]); const r = await fetch('/photo', { method: 'POST', body: f });
  $('state').textContent = r.ok ? 'Photo sent' : r.status === 413 ? 'That photo is too big' : (await r.json()).error; e.target.value = '';
};
join();
