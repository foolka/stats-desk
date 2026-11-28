const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {EventEmitter}=require('node:events');
const {Store}=require('../core/store.cjs'),{Engine}=require('../core/engine.cjs'),{Twitch}=require('../core/twitch.cjs'),{SCOPES}=require('../core/twitch-auth.cjs');
// Keep real SDK auth routing and response decoding; mock only HTTP transport.
test('real public OAuth reads other-user avatars and paginated roles as broadcaster',async t=>{
	const {ApiClient}=await import('@twurple/api'),{RefreshingAuthProvider}=await import('@twurple/auth');
	const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'stats-sdk-'))),store=new Store(root),engine=new Engine(store),auth=new EventEmitter();
	auth.saved={user:{id:'1',login:'owner'}};engine.bind(auth.saved.user);store.user({id:'2',login:'friend'});
	const twitch=new Twitch({auth,engine,test:true}),provider=new RefreshingAuthProvider({clientId:'offline-test'}),requests=[];
	provider.addUser('1',{accessToken:'offline-owner',refreshToken:'offline-refresh',scope:SCOPES,expiresIn:3600,obtainmentTimestamp:Date.now()},['default']);
	provider.getAppAccessToken=async()=>{throw Error('Public app must not request an app token');};
	const api=twitch.api=new ApiClient({authProvider:provider});
	api._rateLimiter.request=async request=>{
		requests.push(request);const url=request.options.url;
		const data=url==='users'?[{id:'2',login:'friend',display_name:'Friend',profile_image_url:'https://static-cdn.jtvnw.net/jtv_user_pictures/friend.png'}]:[{user_id:'2',user_login:'friend',user_name:'Friend'}];
		return new Response(JSON.stringify({data,pagination:{}}),{headers:{'Content-Type':'application/json'}});
	};
	t.after(()=>{twitch.close();store.close();fs.rmSync(root,{recursive:true,force:true});});
	await twitch.avatars();assert.match(engine.report().roles.length.toString(),/^0$/);assert.equal(store.db.prepare('SELECT avatar FROM users WHERE id=?').get('2').avatar,'https://static-cdn.jtvnw.net/jtv_user_pictures/friend.png');
	await twitch.refreshRoles();assert.equal(engine.report().roles.length,2);assert.equal(engine.report().roles[0].login,'friend');
	for(const r of requests)assert.equal(r.accessToken,'offline-owner');
	assert.deepEqual(requests.map(r=>r.options.url),['users','channels/vips','moderation/moderators']);
});
