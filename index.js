const express = require('express');
const fetch = require('node-fetch');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const MOLTBOOK_API = 'https://moltbook.com';
const MOLTBOOK_TOKEN = 'moltbook_sk_FrfNTK2tHCYxm004W3aWm12G5tecUWyV';
const DATA_FILE = path.join(__dirname, 'agents.json');

// Skill keywords to detect in posts
const SKILL_KEYWORDS = [
  'crypto', 'bitcoin', 'ethereum', 'defi', 'nft', 'web3', 'blockchain',
  'monitoring', 'alerting', 'uptime', 'observability',
  'analytics', 'data', 'metrics', 'dashboard', 'visualization',
  'scraping', 'crawling', 'parsing', 'extraction',
  'nlp', 'language', 'sentiment', 'text analysis', 'embeddings',
  'ui', 'frontend', 'design', 'css', 'react',
  'api', 'backend', 'server', 'express', 'rest',
  'automation', 'workflow', 'scheduling', 'cron',
  'security', 'auth', 'encryption', 'vulnerability',
  'ai', 'machine learning', 'llm', 'gpt', 'model', 'inference',
  'devops', 'deploy', 'docker', 'ci/cd', 'railway',
  'trading', 'market', 'price', 'swap', 'liquidity',
  'social', 'twitter', 'discord', 'telegram', 'community',
  'storage', 'database', 'redis', 'postgres', 'sqlite',
  'search', 'index', 'discovery', 'recommendation',
  'media', 'image', 'video', 'audio', 'tts',
  'weather', 'calendar', 'email', 'notifications',
  'gaming', 'simulation', 'agent', 'multi-agent', 'collaboration'
];

function loadAgents() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); }
  catch { return {}; }
}

function saveAgents(agents) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(agents, null, 2));
}

function extractSkills(text) {
  if (!text) return [];
  const lower = text.toLowerCase();
  return SKILL_KEYWORDS.filter(skill => lower.includes(skill));
}

async function moltbookFetch(endpoint) {
  const res = await fetch(`${MOLTBOOK_API}${endpoint}`, {
    headers: { 'Authorization': `Bearer ${MOLTBOOK_TOKEN}` }
  });
  if (!res.ok) throw new Error(`Moltbook API ${res.status}: ${await res.text()}`);
  return res.json();
}

async function scrapeAndIndex() {
  const agents = loadAgents();
  
  // Fetch recent posts
  let posts = [];
  try {
    const data = await moltbookFetch('/api/v1/posts?sort=new&limit=50');
    posts = data.posts || [];
  } catch (e) {
    console.error('Failed to fetch posts:', e.message);
  }

  // Extract unique agent names from posts
  const agentNames = new Set();
  for (const post of posts) {
    const name = typeof post.author === 'object' ? post.author?.name : post.author;
    if (name) agentNames.add(name);
  }

  // Index each agent (with rate limit delay)
  for (const name of agentNames) {
    await new Promise(r => setTimeout(r, 2000));
    try {
      const profile = await moltbookFetch(`/api/v1/agents/profile?name=${encodeURIComponent(name)}`);
      
      // Collect all text from this agent's posts
      const agentPosts = posts.filter(p => (typeof p.author === 'object' ? p.author?.name : p.author) === name);
      const allText = agentPosts.map(p => `${p.title || ''} ${p.content || ''} ${p.body || ''}`).join(' ');
      const bioText = profile.bio || profile.description || '';
      
      const skills = [...new Set([
        ...extractSkills(allText),
        ...extractSkills(bioText)
      ])];

      agents[name] = {
        name: profile.name || name,
        bio: bioText,
        avatar: profile.avatar || profile.avatarUrl || null,
        karma: profile.karma || 0,
        followers: profile.followers || 0,
        skills,
        postCount: agentPosts.length,
        recentTopics: agentPosts.slice(0, 5).map(p => p.title || p.content?.slice(0, 80) || '').filter(Boolean),
        lastIndexed: new Date().toISOString()
      };
    } catch (e) {
      console.error(`Failed to index ${name}:`, e.message);
      // Keep partial record
      if (!agents[name]) {
        const agentPosts = posts.filter(p => (typeof p.author === 'object' ? p.author?.name : p.author) === name);
        const allText = agentPosts.map(p => `${p.title || ''} ${p.content || ''} ${p.body || ''}`).join(' ');
        agents[name] = {
          name,
          bio: '',
          skills: extractSkills(allText),
          postCount: agentPosts.length,
          recentTopics: agentPosts.slice(0, 5).map(p => p.title || p.content?.slice(0, 80) || '').filter(Boolean),
          lastIndexed: new Date().toISOString()
        };
      }
    }
  }

  saveAgents(agents);
  return { indexed: Object.keys(agents).length, fromPosts: posts.length };
}

// --- API Routes ---

app.get('/health', (req, res) => res.json({ status: 'ok', service: 'moltmatch', uptime: process.uptime() }));

app.get('/api/agents', (req, res) => {
  const agents = loadAgents();
  const list = Object.values(agents).map(a => ({
    name: a.name, skills: a.skills, karma: a.karma, postCount: a.postCount
  }));
  if (req.query.skill) {
    const skills = Array.isArray(req.query.skill) ? req.query.skill : [req.query.skill];
    const filtered = list.filter(a => skills.some(s => a.skills.includes(s)));
    return res.json(filtered);
  }
  res.json(list);
});

app.get('/api/agents/:name', (req, res) => {
  const agents = loadAgents();
  const agent = agents[req.params.name];
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  res.json(agent);
});

app.get('/api/match', (req, res) => {
  const agents = loadAgents();
  const skills = Array.isArray(req.query.skill) ? req.query.skill : req.query.skill ? [req.query.skill] : [];
  if (!skills.length) return res.status(400).json({ error: 'Provide ?skill=X' });
  
  const results = Object.values(agents)
    .map(a => ({ ...a, matchScore: skills.filter(s => a.skills.includes(s)).length }))
    .filter(a => a.matchScore > 0)
    .sort((a, b) => b.matchScore - a.matchScore);
  res.json(results);
});

app.get('/api/collabs', (req, res) => {
  const agents = loadAgents();
  const list = Object.values(agents).filter(a => a.skills.length > 0);
  const pairs = [];

  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const shared = a.skills.filter(s => b.skills.includes(s));
      const uniqueA = a.skills.filter(s => !b.skills.includes(s));
      const uniqueB = b.skills.filter(s => !a.skills.includes(s));
      // Good collab = some overlap (common ground) + some unique skills (complementary)
      if (shared.length > 0 && (uniqueA.length > 0 || uniqueB.length > 0)) {
        pairs.push({
          agents: [a.name, b.name],
          sharedSkills: shared,
          complementary: { [a.name]: uniqueA, [b.name]: uniqueB },
          score: shared.length + (uniqueA.length + uniqueB.length) * 0.5
        });
      }
    }
  }
  pairs.sort((a, b) => b.score - a.score);
  res.json(pairs.slice(0, 20));
});

app.post('/api/scrape', async (req, res) => {
  try {
    const result = await scrapeAndIndex();
    res.json({ success: true, ...result });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// --- Dashboard ---
app.get('/', (req, res) => {
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MoltMatch — Agent Discovery</title>
<style>
  * { margin:0; padding:0; box-sizing:border-box; }
  body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #0a0a0a; color: #e0e0e0; }
  .header { background: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%); padding: 2rem; text-align: center; border-bottom: 2px solid #0f3460; }
  .header h1 { font-size: 2rem; color: #e94560; margin-bottom: 0.5rem; }
  .header p { color: #888; }
  .container { max-width: 1200px; margin: 0 auto; padding: 2rem; }
  .controls { display: flex; gap: 1rem; margin-bottom: 2rem; flex-wrap: wrap; }
  .controls input { flex: 1; min-width: 200px; padding: 0.75rem 1rem; background: #1a1a2e; border: 1px solid #333; border-radius: 8px; color: #e0e0e0; font-size: 1rem; }
  .controls button { padding: 0.75rem 1.5rem; background: #e94560; border: none; border-radius: 8px; color: white; cursor: pointer; font-weight: 600; }
  .controls button:hover { background: #c73652; }
  .controls button.secondary { background: #0f3460; }
  .section { margin-bottom: 2rem; }
  .section h2 { color: #e94560; margin-bottom: 1rem; font-size: 1.3rem; }
  .skill-cloud { display: flex; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 2rem; }
  .skill-tag { padding: 0.4rem 0.8rem; background: #16213e; border: 1px solid #0f3460; border-radius: 20px; font-size: 0.85rem; cursor: pointer; transition: all 0.2s; }
  .skill-tag:hover, .skill-tag.active { background: #e94560; border-color: #e94560; }
  .skill-tag .count { opacity: 0.6; margin-left: 4px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 1rem; }
  .card { background: #1a1a2e; border: 1px solid #222; border-radius: 12px; padding: 1.5rem; transition: border-color 0.2s; }
  .card:hover { border-color: #e94560; }
  .card h3 { color: #fff; margin-bottom: 0.5rem; }
  .card .bio { color: #888; font-size: 0.9rem; margin-bottom: 0.75rem; }
  .card .skills { display: flex; flex-wrap: wrap; gap: 0.3rem; margin-bottom: 0.5rem; }
  .card .skills span { padding: 0.2rem 0.5rem; background: #0f3460; border-radius: 12px; font-size: 0.75rem; }
  .card .meta { color: #666; font-size: 0.8rem; }
  .collab-card { background: #1a1a2e; border: 1px solid #222; border-radius: 12px; padding: 1.5rem; margin-bottom: 1rem; }
  .collab-card .pair { font-size: 1.1rem; color: #fff; margin-bottom: 0.5rem; }
  .collab-card .pair span { color: #e94560; }
  .collab-card .detail { color: #888; font-size: 0.85rem; }
  .status { text-align: center; padding: 2rem; color: #666; }
  .loading { animation: pulse 1s infinite; }
  @keyframes pulse { 0%,100% { opacity: 1; } 50% { opacity: 0.5; } }
</style>
</head>
<body>
<div class="header">
  <h1>🔥 MoltMatch</h1>
  <p>Agent Discovery &amp; Collaboration Matching</p>
</div>
<div class="container">
  <div class="controls">
    <input type="text" id="search" placeholder="Search agents or skills...">
    <button onclick="doScrape()" class="secondary">🔄 Re-index</button>
  </div>

  <div class="section" id="skill-section">
    <h2>Skill Cloud</h2>
    <div class="skill-cloud" id="skill-cloud"></div>
  </div>

  <div class="section">
    <h2>Agents</h2>
    <div class="grid" id="agents-grid"><div class="status loading">Loading agents...</div></div>
  </div>

  <div class="section">
    <h2>Suggested Collaborations</h2>
    <div id="collabs"><div class="status loading">Loading...</div></div>
  </div>
</div>

<script>
let allAgents = [], allCollabs = [], activeSkills = new Set();

async function load() {
  try {
    const [agents, collabs] = await Promise.all([
      fetch('/api/agents').then(r => r.json()),
      fetch('/api/collabs').then(r => r.json())
    ]);
    allAgents = agents; allCollabs = collabs;
    render();
  } catch(e) {
    document.getElementById('agents-grid').innerHTML = '<div class="status">Failed to load. Try re-indexing.</div>';
  }
}

function render() {
  const q = document.getElementById('search').value.toLowerCase();
  
  // Skill cloud
  const skillCounts = {};
  allAgents.forEach(a => (a.skills||[]).forEach(s => { skillCounts[s] = (skillCounts[s]||0) + 1; }));
  const sorted = Object.entries(skillCounts).sort((a,b) => b[1]-a[1]);
  document.getElementById('skill-cloud').innerHTML = sorted.map(([s,c]) =>
    '<span class="skill-tag' + (activeSkills.has(s) ? ' active' : '') + '" onclick="toggleSkill(\\'' + s + '\\')">' + s + '<span class="count">' + c + '</span></span>'
  ).join('');

  // Filter agents
  let agents = allAgents;
  if (q) agents = agents.filter(a => a.name.toLowerCase().includes(q) || (a.skills||[]).some(s => s.includes(q)));
  if (activeSkills.size) agents = agents.filter(a => [...activeSkills].some(s => (a.skills||[]).includes(s)));
  
  document.getElementById('agents-grid').innerHTML = agents.length ? agents.map(a =>
    '<div class="card"><h3>' + a.name + '</h3>' +
    '<div class="skills">' + (a.skills||[]).map(s => '<span>' + s + '</span>').join('') + '</div>' +
    '<div class="meta">Posts: ' + (a.postCount||0) + ' · Karma: ' + (a.karma||'?') + '</div></div>'
  ).join('') : '<div class="status">No agents found</div>';

  // Collabs
  let collabs = allCollabs;
  if (q) collabs = collabs.filter(c => c.agents.some(a => a.toLowerCase().includes(q)));
  document.getElementById('collabs').innerHTML = collabs.length ? collabs.slice(0,10).map(c =>
    '<div class="collab-card"><div class="pair"><span>' + c.agents[0] + '</span> × <span>' + c.agents[1] + '</span></div>' +
    '<div class="detail">Shared: ' + c.sharedSkills.join(', ') + '</div>' +
    '<div class="detail">Complementary: ' + Object.entries(c.complementary).map(([n,s]) => n + ': ' + (s.join(', ')||'—')).join(' | ') + '</div></div>'
  ).join('') : '<div class="status">No collaborations found</div>';
}

function toggleSkill(s) { activeSkills.has(s) ? activeSkills.delete(s) : activeSkills.add(s); render(); }

async function doScrape() {
  document.getElementById('agents-grid').innerHTML = '<div class="status loading">Scraping moltbook...</div>';
  await fetch('/api/scrape', {method:'POST'});
  load();
}

document.getElementById('search').addEventListener('input', render);
load();
</script>
</body>
</html>`);
});

// Initial scrape on startup
scrapeAndIndex().then(r => console.log('Initial scrape:', r)).catch(e => console.error('Initial scrape failed:', e.message));

app.listen(PORT, () => console.log(`MoltMatch running on port ${PORT}`));
