import { serializeJsonForScript } from "./sanitize";
import type { SnapshotContextPayload } from "./types";

/**
 * Generates the synchronous `<head>` sandbox shim injected BEFORE any frozen
 * page scripts execute. Neutralizes Firebase, Google Analytics, Turnstile,
 * Cloudflare Insights, consent banners, and mutating `/api/*` calls while
 * serving optional frozen JSON API mocks and syncing scroll + routes in Split mode.
 */
export function buildSandboxHeadHtml(ctx: SnapshotContextPayload): string {
  const payload = serializeJsonForScript(ctx);
  return `<script data-hmziq-diff-sandbox>(function(){
var CTX=${payload};
window.__HMZIQ_DIFF__=CTX;
var BLOCKED=[
  "firebaseio.com","firebasestorage.app","firebasestorage.googleapis.com",
  "firebaseinstallations.googleapis.com","firebase.googleapis.com",
  "identitytoolkit.googleapis.com","securetoken.googleapis.com",
  "google-analytics.com","analytics.google.com","googletagmanager.com",
  "doubleclick.net","googlesyndication.com",
  "challenges.cloudflare.com","cloudflareinsights.com",
  "plausible.io","posthog.com","sentry.io"
];
var BASE="/"+CTX.siteId+"/"+CTX.currentEra;
var LIVE=(CTX.liveOrigin||"").replace(/\\/+$/,"");
var FROZEN=CTX.frozenApis||{};

function currentRoutePath(){
  var p=location.pathname||"/";
  if(p===BASE||p===BASE+"/")return "/";
  if(p.indexOf(BASE+"/")===0)return p.slice(BASE.length)||"/";
  return "/";
}

function isBlockedHost(raw){
  if(!raw)return false;
  try{
    var u=new URL(raw,location.href);
    var h=u.hostname.toLowerCase();
    for(var i=0;i<BLOCKED.length;i++){
      var s=BLOCKED[i];
      if(h===s||h.endsWith("."+s))return true;
    }
  }catch(_){}
  return false;
}

function isApiUrl(raw,method){
  if(!raw)return false;
  try{
    var u=new URL(raw,location.href);
    var p=u.pathname;
    if(p.indexOf(BASE+"/")===0)p=p.slice(BASE.length);
    if(p==="/api"||p.indexOf("/api/")===0)return true;
    if(LIVE&&u.origin===LIVE&&p.indexOf("/api/")===0)return true;
    if(method&&/^(POST|PUT|PATCH|DELETE)$/i.test(method)&&u.origin===location.origin)return true;
  }catch(_){}
  return false;
}

function notifyBlocked(reason){
  try{
    window.dispatchEvent(new CustomEvent("hmziq-diff:blocked",{detail:{reason:reason}}));
  }catch(_){}
}

// Keep analytics consent banners permanently suppressed inside frozen views.
try{
  if(localStorage.getItem("analytics_consent")===null){
    localStorage.setItem("analytics_consent","false");
  }
}catch(_){}
window.__initAnalytics=function(){};

// Patch fetch: serve frozen JSON mocks, silently stub Firebase/GA, block /api/*.
if(typeof window.fetch==="function"){
  var origFetch=window.fetch.bind(window);
  window.fetch=function(input,init){
    var url=typeof input==="string"?input:(input&&input.url?input.url:String(input));
    var method=(init&&init.method)||(input&&input.method)||"GET";
    if(Object.prototype.hasOwnProperty.call(FROZEN,url)){
      return origFetch(BASE+"/"+FROZEN[url].replace(/^\\//,""));
    }
    if(isBlockedHost(url)){
      return Promise.resolve(new Response("{}",{status:200,headers:{"content-type":"application/json"}}));
    }
    if(isApiUrl(url,method)){
      notifyBlocked("Live APIs and forms are disabled in frozen snapshots.");
      return Promise.resolve(new Response(JSON.stringify({
        ok:false,
        frozen:true,
        error:"Frozen snapshot — live API disabled. Open the live site to submit."
      }),{status:503,headers:{"content-type":"application/json"}}));
    }
    return origFetch(input,init);
  };
}

// Patch sendBeacon so Firebase/analytics beacons never fire.
if(navigator&&typeof navigator.sendBeacon==="function"){
  var origBeacon=navigator.sendBeacon.bind(navigator);
  navigator.sendBeacon=function(url,data){
    if(isBlockedHost(url)||isApiUrl(url,"POST"))return true;
    return origBeacon(url,data);
  };
}

// Patch XMLHttpRequest for any legacy XHR calls.
if(typeof XMLHttpRequest==="function"){
  var origOpen=XMLHttpRequest.prototype.open;
  var origSend=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open=function(method,url){
    this.__diffBlocked=isBlockedHost(url)||isApiUrl(url,method);
    if(this.__diffBlocked){
      this.__diffIsApi=isApiUrl(url,method);
      return;
    }
    return origOpen.apply(this,arguments);
  };
  XMLHttpRequest.prototype.send=function(){
    if(this.__diffBlocked){
      if(this.__diffIsApi)notifyBlocked("Live APIs and forms are disabled in frozen snapshots.");
      var self=this;
      setTimeout(function(){
        try{
          Object.defineProperty(self,"readyState",{value:4});
          Object.defineProperty(self,"status",{value:self.__diffIsApi?503:200});
          Object.defineProperty(self,"responseText",{value:"{}"});
          if(typeof self.onreadystatechange==="function")self.onreadystatechange();
          if(typeof self.onload==="function")self.onload();
        }catch(_){}
      },0);
      return;
    }
    return origSend.apply(this,arguments);
  };
}

// Block dynamically injected Firebase / gtag / Turnstile <script> tags across ALL DOM insertion APIs.
function isBlockedScriptNode(node){
  if(!node||node.tagName!=="SCRIPT")return false;
  var src=node.src||(node.getAttribute&&node.getAttribute("src"))||"";
  return isBlockedHost(src);
}

function wrapSingleInsert(proto,fnName){
  var orig=proto[fnName];
  if(typeof orig!=="function")return;
  proto[fnName]=function(node){
    if(isBlockedScriptNode(node)){
      setTimeout(function(){
        if(typeof node.onload==="function")try{node.onload(new Event("load"));}catch(_){}
      },0);
      return node;
    }
    return orig.apply(this,arguments);
  };
}

function wrapVariadicInsert(proto,fnName){
  var orig=proto[fnName];
  if(typeof orig!=="function")return;
  proto[fnName]=function(){
    var filtered=[];
    for(var i=0;i<arguments.length;i++){
      var node=arguments[i];
      if(isBlockedScriptNode(node)){
        (function(n){
          setTimeout(function(){
            if(typeof n.onload==="function")try{n.onload(new Event("load"));}catch(_){}
          },0);
        })(node);
      }else{
        filtered.push(node);
      }
    }
    if(filtered.length===0)return;
    return orig.apply(this,filtered);
  };
}

wrapSingleInsert(Node.prototype,"appendChild");
wrapSingleInsert(Node.prototype,"insertBefore");
wrapVariadicInsert(Element.prototype,"append");
wrapVariadicInsert(Element.prototype,"prepend");
wrapVariadicInsert(Document.prototype,"append");
wrapVariadicInsert(Document.prototype,"prepend");

// Intercept newsletter / POST form submissions cleanly.
document.addEventListener("submit",function(e){
  var form=e.target;
  if(!form||form.tagName!=="FORM")return;
  var method=(form.getAttribute("method")||"get").toLowerCase();
  var action=form.getAttribute("action")||"";
  if(form.hasAttribute("data-newsletter")||method!=="get"||isApiUrl(action,"POST")){
    e.preventDefault();
    e.stopImmediatePropagation();
    notifyBlocked("Forms and newsletter signups are disabled in frozen snapshots.");
  }
},true);

// Restore scroll position when flipping Before <-> After on the same route.
try{
  var raw=sessionStorage.getItem("hmziq-diff:scroll");
  if(raw){
    sessionStorage.removeItem("hmziq-diff:scroll");
    var saved=JSON.parse(raw);
    if(saved&&saved.siteId===CTX.siteId&&typeof saved.y==="number"){
      window.addEventListener("DOMContentLoaded",function(){
        requestAnimationFrame(function(){window.scrollTo(0,saved.y);});
      });
    }
  }
}catch(_){}

// Smooth, interruptible, delta-driven scroll sync + route sync inside /__split/<site>.
if(window.parent!==window){
  var suppressUntil=0;
  var lastWheelAt=0;
  var lastUserInput=0;
  var lastKnownY=window.scrollY;
  var sendRafId=0;
  var glideRafId=0;
  var glideTargetY=0;
  var glideLastTs=0;

  function cancelGlide(){
    if(glideRafId){
      cancelAnimationFrame(glideRafId);
      glideRafId=0;
    }
    suppressUntil=0;
  }

  function startGlideTo(targetY){
    var max=Math.max(0,document.documentElement.scrollHeight-window.innerHeight);
    glideTargetY=Math.min(max,Math.max(0,targetY));
    if(glideRafId)return;
    glideLastTs=performance.now();

    function tick(now){
      var dt=Math.min(0.05,Math.max(0.001,(now-glideLastTs)/1000));
      glideLastTs=now;
      var current=window.scrollY;
      var diff=glideTargetY-current;

      if(Math.abs(diff)<0.75){
        suppressUntil=now+140;
        var snapped=Math.round(glideTargetY);
        lastKnownY=snapped;
        try{window.scrollTo({top:snapped,behavior:"instant"});}
        catch(_){window.scrollTo(0,snapped);}
        glideRafId=0;
        return;
      }

      // Smooth damped glide (~260-440ms settle depending on jump size).
      var dist=Math.abs(diff);
      var t=Math.min(1,Math.max(0,(dist-120)/480));
      var lambda=11-t*4.5;
      var nextY=current+diff*(1-Math.exp(-lambda*dt));

      suppressUntil=now+140;
      lastKnownY=nextY;
      try{window.scrollTo({top:nextY,behavior:"instant"});}
      catch(_){window.scrollTo(0,nextY);}
      glideRafId=requestAnimationFrame(tick);
    }

    glideRafId=requestAnimationFrame(tick);
  }

  // Wheel events forward deltaY directly (works even after the shorter pane hits its bottom wall).
  window.addEventListener("wheel",function(ev){
    cancelGlide();
    var now=performance.now();
    lastWheelAt=now;
    lastUserInput=now;
    lastKnownY=window.scrollY;

    var dy=ev.deltaY||0;
    if(ev.deltaMode===1)dy*=40;
    else if(ev.deltaMode===2)dy*=window.innerHeight;
    if(dy===0)return;

    try{
      window.parent.postMessage({
        type:"hmziq-diff:scroll-delta",
        era:CTX.currentEra,
        deltaY:dy
      },location.origin);
    }catch(_){}
  },{passive:true});

  function markNonWheelInput(){
    cancelGlide();
    lastUserInput=performance.now();
    lastKnownY=window.scrollY;
    try{
      window.parent.postMessage({type:"hmziq-diff:claim-leader",era:CTX.currentEra},location.origin);
    }catch(_){}
  }
  window.addEventListener("touchstart",markNonWheelInput,{passive:true});
  window.addEventListener("touchmove",markNonWheelInput,{passive:true});
  window.addEventListener("pointerdown",markNonWheelInput,{passive:true});
  window.addEventListener("keydown",markNonWheelInput,{passive:true});

  function notifyRoute(){
    lastKnownY=window.scrollY;
    try{
      window.parent.postMessage({
        type:"hmziq-diff:route",
        era:CTX.currentEra,
        routePath:currentRoutePath()
      },location.origin);
    }catch(_){}
  }
  window.addEventListener("DOMContentLoaded",notifyRoute);
  document.addEventListener("astro:page-load",notifyRoute);
  window.addEventListener("popstate",notifyRoute);

  // Fallback delta sync for scrollbar drag, touch scroll, and keyboard navigation.
  window.addEventListener("scroll",function(){
    var now=performance.now();
    var currentY=window.scrollY;
    var deltaY=currentY-lastKnownY;
    lastKnownY=currentY;

    if(glideRafId||now<suppressUntil)return;
    if(now-lastWheelAt<250)return;
    if(now-lastUserInput>1200)return;
    if(Math.abs(deltaY)<0.5)return;

    if(sendRafId)return;
    var pendingDelta=deltaY;
    sendRafId=requestAnimationFrame(function(){
      sendRafId=0;
      if(glideRafId||performance.now()<suppressUntil)return;
      try{
        window.parent.postMessage({
          type:"hmziq-diff:scroll-delta",
          era:CTX.currentEra,
          deltaY:pendingDelta
        },location.origin);
      }catch(_){}
    });
  },{passive:true});

  window.addEventListener("message",function(ev){
    if(ev.origin!==location.origin||!ev.data)return;
    if(ev.data.type==="hmziq-diff:cancel-glide"){
      cancelGlide();
      return;
    }
    if(ev.data.type==="hmziq-diff:apply-delta"&&typeof ev.data.deltaY==="number"){
      var max=Math.max(0,document.documentElement.scrollHeight-window.innerHeight);
      if(max<=0)return;
      var baseY=glideRafId?glideTargetY:window.scrollY;
      var nextTarget=Math.min(max,Math.max(0,baseY+ev.data.deltaY));
      if(Math.abs(window.scrollY-nextTarget)<0.75&&!glideRafId)return;
      startGlideTo(nextTarget);
    }
  });
}
})();</script>`;
}
