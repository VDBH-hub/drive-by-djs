const redirect = new URL('./', location.href).href;
const read = key => localStorage.getItem(key) || '';
const element = id => document.getElementById(id);
const google = 'https://www.google.com/maps/';
const scopes = 'playlist-read-private playlist-read-collaborative user-read-playback-state user-modify-playback-state streaming user-read-email user-read-private';
let position, watch, destination = '';
let token, refreshing, player, webDevice;
let playback = null;

function drawMap() {
  const key = read('mapsKey');
  const center = position || '51.986,5.498';
  const params = new URLSearchParams(key
    ? {key, ...(destination ? {q:destination, center} : {center,zoom:'14'}),language:'nl'}
    : {q:destination || center,z:'14',output:'embed'});
  const src = google + (key ? 'embed/v1/' + (destination ? 'place' : 'view') : '') + '?' + params;
  if (element('liveMap').src !== src) element('liveMap').src = src;
}

function trackLocation() {
  if (watch !== undefined) {
    navigator.geolocation.clearWatch(watch);
    watch = undefined;
    element('followMap').textContent = 'Volg locatie';
    return;
  }
  if (!navigator.geolocation) return;
  destination = '';
  let lastUpdate = 0;
  watch = navigator.geolocation.watchPosition(({coords}) => {
    if (Date.now() - lastUpdate < 15000) return;
    lastUpdate = Date.now();
    position = coords.latitude.toFixed(4) + ',' + coords.longitude.toFixed(4);
    drawMap();
  }, () => {
    navigator.geolocation.clearWatch(watch);
    watch = undefined;
    element('followMap').textContent = 'Locatie niet beschikbaar · opnieuw proberen';
  });
  element('followMap').textContent = 'Stop volgen';
}

function routeLinks(value) {
  destination = value.trim();
  const g = new URL(google + 'dir/');
  const a = new URL('https://maps.apple.com/directions');
  g.search = new URLSearchParams({api:'1',destination,travelmode:'driving',dir_action:'navigate'});
  a.search = new URLSearchParams({destination,mode:'driving'});
  element('googleRoute').href = destination ? g.href : google;
  element('appleRoute').href = destination ? a.href : 'https://maps.apple.com/';
}
function showMapOptions() {
  const input = element('destination');
  input.value = destination;
  routeLinks(destination);
  input.oninput = () => routeLinks(input.value);
  element('routeForm').onsubmit = event => {
    event.preventDefault();
    routeLinks(input.value);
    drawMap();
    tab('Home');
  };
}

function b64(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
}
async function connectSpotify() {
  const id = read('spotifyClient');
  if (!id) { tab('Opties'); element('spotifyClient').focus(); return; }
  const verifier = b64(crypto.getRandomValues(new Uint8Array(48)));
  const state = b64(crypto.getRandomValues(new Uint8Array(24)));
  sessionStorage.setItem('spotifyAuth', JSON.stringify({verifier,state}));
  const challenge = b64(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
  location.href = 'https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id:id,response_type:'code',redirect_uri:redirect,code_challenge_method:'S256',code_challenge:challenge,state,scope:scopes
  });
}
async function exchange(params) {
  const response = await fetch('https://accounts.spotify.com/api/token',{
    method:'POST',body:new URLSearchParams({client_id:read('spotifyClient'),...params})
  });
  if (!response.ok) throw Error('Spotify-aanmelding verlopen. Koppel je account opnieuw.');
  const result = await response.json();
  token = {...result, expires:Date.now()+result.expires_in*1000, refresh_token:result.refresh_token || token?.refresh_token};
  sessionStorage.setItem('spotifySession',JSON.stringify(token));
}
async function accessToken() {
  if (!token) throw Error('Koppel je Spotify-account.');
  if (token.expires > Date.now()+30000) return token.access_token;
  refreshing ||= exchange({grant_type:'refresh_token',refresh_token:token.refresh_token}).finally(() => {refreshing = undefined;});
  await refreshing;
  return token.access_token;
}
async function api(path, method='GET', payload) {
  const response = await fetch('https://api.spotify.com/v1'+path,{
    method,headers:{Authorization:'Bearer '+await accessToken(),...(payload ? {'Content-Type':'application/json'} : {})},
    body:payload ? JSON.stringify(payload) : undefined
  });
  if (response.status===204) return null;
  if (response.ok) return response.json();
  if (response.status===403) throw Error('Spotify weigert toegang. Controleer Premium en de gebruikerslijst van je Spotify-app.');
  if (response.status===404) throw Error('Open Spotify op je iPad of een ander Spotify Connect-apparaat en start daar één nummer.');
  if (response.status===429) throw Error('Spotify ontvangt te veel verzoeken. Probeer het later opnieuw.');
  throw Error('Spotify-verzoek mislukt ('+response.status+').');
}
function report(error) {
  const status=element('musicStatus') || element('spotifyStatus');
  status.textContent=error.message;
}
function action(operation) {
  return async event => {
    event?.preventDefault();
    try { await operation(); } catch(error) { report(error); }
  };
}
async function updatePlayback() {
  if (!token) return;
  playback = await api('/me/player');
  const item = playback?.item;
  element('spotifyTitle').textContent = item?.name || 'Spotify';
  element('spotifyStatus').textContent = item
    ? (item.artists?.map(artist => artist.name).join(', ') || item.show?.name || playback.device?.name || '')
    : 'Kies muziek of open Spotify op een afspeelapparaat.';
  const cover = item?.album?.images?.[0]?.url || item?.images?.[0]?.url;
  element('spotifyCover').src = cover || 'album.jpg';
  element('spotifyToggle').textContent = playback?.is_playing ? 'Pauze' : 'Afspelen';
}
async function play(uri,type) {
  if (player && webDevice) await player.activateElement();
  const device = webDevice ? '?device_id='+encodeURIComponent(webDevice) : '';
  await api('/me/player/play'+device,'PUT',type==='track' ? {uris:[uri]} : {context_uri:uri});
  element('musicStatus').textContent='Afspeelopdracht verzonden.';
  window.setTimeout(action(updatePlayback),1100);
}
function showItems(items,container,type) {
  for (const item of items.filter(item => item?.uri && item?.name)) {
    const row=document.createElement('li');
    const link=document.createElement('a');
    const button=document.createElement('button');
    link.textContent=item.name+(item.artists?.length ? ' · '+item.artists.map(artist => artist.name).join(', ') : '');
    link.href=item.external_urls?.spotify || 'https://open.spotify.com/';
    link.target='_blank';
    link.rel='noopener';
    button.type='button';
    button.textContent='Speel af';
    button.onclick=action(() => play(item.uri,type));
    row.append(link,button);
    container.append(row);
  }
}
function music() {
  element('spotifyConnect').hidden=Boolean(token);
  element('spotifyControls').hidden=!token;
  if (!token) return;
  let offset=0;
  const list=element('spotifyPlaylists');
  const more=element('playlistMore');
  more.onclick=action(async () => {
    const data=await api('/me/playlists?limit=20&offset='+offset);
    showItems(data.items,list,'playlist');
    offset+=data.items.length;
    more.hidden=!data.next;
    if (!offset) element('musicStatus').textContent='Geen playlists gevonden.';
  });
  element('spotifySearch').onsubmit=action(async () => {
    const query=element('spotifyQuery').value.trim();
    if (!query) return;
    const data=await api('/search?'+new URLSearchParams({q:query,type:'track,playlist',limit:'10'}));
    const results=element('spotifyResults');
    results.replaceChildren();
    showItems(data.tracks?.items || [],results,'track');
    showItems(data.playlists?.items || [],results,'playlist');
    element('musicStatus').textContent=results.childElementCount ? '' : 'Geen resultaten.';
  });
}
function startWebPlayer() {
  if (player) return player.activateElement();
  if (!window.Spotify) throw Error('De Spotify-speler wordt nog geladen. Probeer het opnieuw of open de Spotify-app.');
  player=new Spotify.Player({name:'Drive by DJS',volume:0.6,getOAuthToken:callback => accessToken().then(callback).catch(report)});
  player.addListener('ready',({device_id}) => {webDevice=device_id; element('musicStatus').textContent='iPad-speler klaar. Kies een nummer of playlist.';});
  player.addListener('not_ready',() => { webDevice=undefined; });
  for (const name of ['initialization_error','authentication_error','account_error','playback_error']) player.addListener(name,report);
  const activation=player.activateElement();
  player.connect().then(connected => {if (!connected) {player=null; report(Error('Spotify-speler kon geen verbinding maken.'));}}).catch(report);
  return activation;
}
function integrationOptions() {
  for (const key of ['mapsKey','spotifyClient']) element(key).value=read(key);
  element('integrationForm').onsubmit=event => {
    event.preventDefault();
    const previous=read('spotifyClient');
    for (const key of ['mapsKey','spotifyClient']) localStorage.setItem(key,element(key).value.trim());
    if (previous!==read('spotifyClient')) disconnectSpotify();
    drawMap();
    element('integrationSaved').textContent='Instellingen opgeslagen op dit apparaat.';
  };
}
function disconnectSpotify() {
  player?.disconnect();
  player=null;
  webDevice=undefined;
  token=null;
  playback=null;
  sessionStorage.removeItem('spotifySession');
  element('spotifyTitle').textContent='Spotify';
  element('spotifyStatus').textContent='Koppel je account bij Muziek.';
  element('spotifyCover').src='album.jpg';
  element('spotifyToggle').textContent='Afspelen';
}
async function initIntegrations() {
  drawMap();
  element('followMap').onclick=trackLocation;
  element('spotifyToggle').onclick=action(async () => {
    if (!token) {tab('Muziek');return;}
    await api('/me/player/'+(playback?.is_playing ? 'pause' : 'play'),'PUT');
    window.setTimeout(action(updatePlayback),1100);
  });
  try { token=JSON.parse(sessionStorage.getItem('spotifySession')); } catch {}
  const params=new URLSearchParams(location.search);
  if (params.has('code') || params.has('error')) {
    history.replaceState(null,'',redirect);
    const auth=JSON.parse(sessionStorage.getItem('spotifyAuth') || 'null');
    sessionStorage.removeItem('spotifyAuth');
    tab('Muziek');
    try {
      if (!auth || auth.state!==params.get('state') || !params.get('code')) throw Error('Spotify-aanmelding afgebroken. Probeer opnieuw.');
      await exchange({grant_type:'authorization_code',code:params.get('code'),code_verifier:auth.verifier,redirect_uri:redirect});
      music();
    } catch(error) {report(error);}
  }
  if(token) await updatePlayback();
}
window.onSpotifyWebPlaybackSDKReady=() => {};
action(initIntegrations)();
setInterval(() => {if (token && !document.hidden) action(updatePlayback)();},20000);
