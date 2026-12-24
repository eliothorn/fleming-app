"use client";
import { useState, useEffect, useRef, useCallback, createContext, useContext } from "react";
import Icon from "@/components/ui/Icon";
import PhotoCapture, { StoredPhoto, shrink } from "@/components/ui/PhotoCapture";
import { onAndroidBack, minimizeNativeApp, attachNativePushHandlers } from "@/lib/native";
import { officeDate } from "@/lib/buildium/renewals";

// Live Buildium data that deep children need without threading props through
// every screen: the real vendor roster (100+, vs the 5-company demo list) and
// whether writes/notifications actually reach anything yet.
const LiveCtx = createContext(null);
const useLive = () => useContext(LiveCtx) || {};

// Who is signed in, for the two places that show their own face — the header
// badge and the profile card. `avatarVersion` bumps when the picture changes so
// the <img> re-requests instead of showing the browser's cached old one.
const MeCtx = createContext(null);
const useMe = () => useContext(MeCtx) || {};

// Design tokens — Stephen Fleming Realty brand guide. Mirrors globals.css for the
// inline-styled components ported from the demo.
//
// Gold (#C8A15A) is measured at 2.12:1 on sand and 2.41:1 on white, so it never
// carries small text on a light surface. It appears on navy (7.12:1), as rules
// and borders, and as icon accents.
const C = {
  primary:"#0D1B33", primaryHover:"#071223", primaryLight:"#E7E9ED",
  gold:"#C8A15A", goldSoft:"#F5EEE1", goldDeep:"#8A6828",
  slate:"#4A6A80",
  bg:"#F2F0EB", card:"#fff", sunken:"#FAF8F4",
  border:"#E5E1D8", borderStrong:"#D3CEC2",
  text:"#0D1B33", body:"#333333", muted:"#4A6A80", faint:"#4A6A80",
  urgent:   {bg:"#FDF2F0",text:"#B91C1C",border:"#F3D3CD",bar:"#B91C1C"},
  pending:  {bg:"#FBF3E8",text:"#B45309",border:"#EDDBBF",bar:"#B45309"},
  scheduled:{bg:"#EEF2FB",text:"#1D4ED8",border:"#CBD8F0",bar:"#1D4ED8"},
  review:   {bg:"#F3F0FA",text:"#6D28D9",border:"#DCD3F0",bar:"#6D28D9"},
  done:     {bg:"#EFF6F0",text:"#15803D",border:"#C8E0CD",bar:"#15803D"},
  // Warm-tinted depth so cards sit on sand instead of floating on cool grey.
  shadowSm:"0 1px 2px rgba(13,27,51,.05), 0 1px 3px rgba(13,27,51,.03)",
  shadow:"0 1px 2px rgba(13,27,51,.05), 0 4px 12px rgba(13,27,51,.07)",
  shadowLg:"0 2px 4px rgba(13,27,51,.05), 0 12px 28px rgba(13,27,51,.11)",
  shadowBrand:"0 2px 6px rgba(13,27,51,.22), 0 10px 24px rgba(13,27,51,.26)",
  r:{sm:8, md:12, lg:16, xl:20},
  display:"var(--font-display), Georgia, serif",
};

// Where residents actually pay: the office's Buildium Resident Center. Linked
// from the balance on Home and, always, from Profile. The office's Buildium
// address changed from dangelo-realty to fleming-realty by 2026-12-18; the old
// one now only shows "invalid account".
//
// This is Buildium's "new payment" form rather than its front door. Someone
// still signed in there lands on the form; anyone else gets the same sign-in
// page, which then carries them on to the form instead of to a dashboard.
const PAY_URL = "https://fleming-realty.managebuilding.com/Resident/portal/payments/new";

// Role colours drawn from the brand palette rather than arbitrary hues. Every
// pairing below was contrast-checked: white initials on the avatar colour and
// the label text on its own soft background both clear 4.5:1.
const ROLES = {
  employee:{key:"employee",name:"Marcus J.",sub:"Leasing & Inspections",init:"M",color:"#0D1B33",label:"Employee", labelBg:"#E7E9ED",labelText:"#0D1B33",homeIcon:"grid"},
  vendor:  {key:"vendor",  name:"Daflure HVAC",sub:"HVAC · Plumbing Vendor",init:"Z",color:"#333333",label:"Vendor",  labelBg:"#EDEBE7",labelText:"#333333",homeIcon:"wrench"},
  resident:{key:"resident",name:"Sarah M.", sub:"Unit 4B · 214 Walnut St",init:"S",color:"#7C5D24",label:"Resident",labelBg:"#F5EEE1",labelText:"#7C5D24",homeIcon:"house"},
  owner:   {key:"owner",   name:"Robert H.",sub:"Portfolio · 3 Properties",init:"R",color:"#4A6A80",label:"Owner",   labelBg:"#EAF0F3",labelText:"#4A6A80",homeIcon:"building"},
  applicant:{key:"applicant",name:"Jordan K.",sub:"Prospective Resident",init:"J",color:"#2C4A5E",label:"Applicant",labelBg:"#E8EFF3",labelText:"#2C4A5E",homeIcon:"clipboard"},
};

// The seeded demo vendors, work orders, properties and resident balances that
// used to live here are gone. Nothing rendered them any more — every screen
// reads live Buildium data or an honest empty state — but leaving them in was a
// standing invitation to wire invented residents and invented arrears back in
// by accident. The mock store still holds equivalents for demo mode, which is
// the one place they belong.

const SM = {
  urgent:   {label:"Urgent",      bg:"#FEF2F2",text:"#B91C1C",border:"#FECACA",bar:"#EF4444"},
  pending:  {label:"Awaiting",    bg:"#FFF7ED",text:"#C2410C",border:"#FED7AA",bar:"#F97316"},
  scheduled:{label:"Scheduled",   bg:"#EFF6FF",text:"#1D4ED8",border:"#BFDBFE",bar:"#3B82F6"},
  review:   {label:"Needs review",bg:"#F5F3FF",text:"#6D28D9",border:"#DDD6FE",bar:"#7C3AED"},
  done:     {label:"Done",        bg:"#F0FDF4",text:"#15803D",border:"#BBF7D0",bar:"#22C55E"},
};

// ── SHARED ────────────────────────────────────────────────────────────────────
// Buildium dates arrive as "YYYY-MM-DD". Render them human-readably, and render
// nothing we don't actually have.
const fmtDate = (d) => {
  if (!d) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d));
  if (!m) return String(d);
  const MON = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `${MON[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}`;
};
// The office number, defined once so it cannot drift between screens. Rendered
// as a tel: link — on a phone, "call the office" should actually place the call.
const OFFICE_PHONE = "717-774-7791";
const OFFICE_PHONE_TEL = "+17177747791";
const CallOffice = ({label="call the office"}) => (
  <a href={`tel:${OFFICE_PHONE_TEL}`} style={{color:"inherit",fontWeight:700,textDecoration:"underline"}}>
    {label} on {OFFICE_PHONE}
  </a>
);

// Money always to the cent — a rent balance shown as "$1,206" reads as an
// estimate, and people query estimates.
const money = (n) =>
  "$" + Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Was hardcoded to "Good morning" whatever the hour. Runs in the browser, so it
// follows the reader's own clock rather than the server's.
const greeting = () => {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
};

const Badge = ({status}) => { const m=SM[status]; return <span style={{display:"inline-flex",alignItems:"center",gap:5,fontSize:10,fontWeight:700,letterSpacing:".02em",padding:"3px 10px",borderRadius:20,background:m.bg,color:m.text,border:`1px solid ${m.border}`,whiteSpace:"nowrap"}}><span style={{width:5,height:5,borderRadius:"50%",background:m.bar,flexShrink:0}} />{m.label}</span>; };

const VendorAvatar = ({v, size=20}) => {
  const [imgErr, setImgErr] = useState(false);
  if (v?.logo && !imgErr) {
    return <img src={v.logo} alt={v.name} onError={()=>setImgErr(true)} style={{width:size,height:size,borderRadius:"50%",objectFit:"contain",background:"#fff",border:"1px solid #E5E1D8",flexShrink:0,padding:2}} />;
  }
  return <div style={{width:size,height:size,borderRadius:"50%",background:v?v.color:"#B0B5C3",display:"flex",alignItems:"center",justifyContent:"center",fontSize:size<=18?7:size<=24?9:11,fontWeight:700,color:"#fff",flexShrink:0,letterSpacing:"-.5px"}}>{v?v.initials:"?"}</div>;
};

// Someone's own profile picture, falling back to the initials circle that was
// there before. The storage path is derived from the user id, so "has a picture"
// is answered by whether the request 404s — there is no flag to keep in step.
//
// `roleShown` guards the demo role-switcher: viewing the app as another role
// should not put your face on their badge.
// Which accounts are known to have no picture, remembered across mounts.
//
// Every screen renders an Avatar, and the "no picture" answer used to live in
// one component's state. Navigating anywhere mounted a fresh one, which asked
// again and logged another 404. Measured over one ordinary session: eight
// failed requests, and they were the only errors in the console, which is
// exactly how a real error goes unnoticed. Most residents will never set a
// picture, so this is the common path, not the edge case.
//
// Keyed by version as well as id, so an upload invalidates it.
const noAvatar = new Set();

const Avatar = ({size=40, initial="?", color=C.primary, fontSize, roleShown, ring}) => {
  const {userId, role, avatarVersion=0} = useMe();
  const mine = userId && (!roleShown || roleShown===role);
  const key = `${userId}:${avatarVersion}`;
  const [failed,setFailed] = useState(()=>noAvatar.has(key));
  // A new upload must clear a previous failure, or the fallback would stick.
  useEffect(()=>{ setFailed(noAvatar.has(key)); }, [key]);

  const base = {width:size,height:size,borderRadius:"50%",flexShrink:0,display:"flex",alignItems:"center",justifyContent:"center",...(ring?{boxShadow:ring}:{})};
  if (mine && !failed) {
    return <img
      src={`/api/profile/avatar?userId=${encodeURIComponent(userId)}&v=${avatarVersion}`}
      alt="" onError={()=>{ noAvatar.add(key); setFailed(true); }}
      style={{...base,objectFit:"cover",background:color,border:`1.5px solid ${C.border}`}} />;
  }
  return <div style={{...base,background:color,color:"#fff",fontWeight:700,fontSize:fontSize??Math.round(size*.38)}}>{initial}</div>;
};

// The broker's own photo of a building, fetched only once the card scrolls into
// view — each one costs two Buildium requests against a 10/s limit, so loading
// 25 at once would starve the rest of the app.
//
// Where no photo exists (~40% of the portfolio) this stays a typographic tile
// carrying the property's own initials. It deliberately does NOT fall back to
// stock architecture: a handsome building that isn't theirs is a lie a resident
// or owner would spot immediately.
function PropertyPhoto({propertyId,name,height=104}) {
  // The endpoint serves the bytes and 404s when there is no photo, so the <img>
  // can point straight at it: onError keeps the tile. Handing the browser
  // Buildium's own signed link does not work — those expire after 302 seconds.
  const [src,setSrc]       = useState(null);
  const [loaded,setLoaded] = useState(false);
  const ref = useRef(null);

  useEffect(()=>{
    if (propertyId==null||!ref.current) return;
    const show=()=>setSrc(`/api/buildium/property-image?propertyId=${encodeURIComponent(propertyId)}`);
    if (typeof IntersectionObserver==="undefined") { show(); return; }
    const io=new IntersectionObserver(es=>{ if(es.some(e=>e.isIntersecting)){ io.disconnect(); show(); } },{rootMargin:"250px"});
    io.observe(ref.current);
    return ()=>io.disconnect();
  },[propertyId]);

  // Strip a leading street number so the initials read as the street, not "12".
  const initials=(String(name||"").replace(/^[\d\s\-–—]+/,"").trim().slice(0,2).toUpperCase())||"FR";

  return (
    <div ref={ref} style={{height,background:`linear-gradient(135deg,${C.primary},#2C4A5E)`,position:"relative",overflow:"hidden",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
      {!loaded&&(
        <span style={{fontFamily:C.display,fontSize:32,fontWeight:600,letterSpacing:".1em",color:"rgba(255,255,255,.26)",userSelect:"none"}}>{initials}</span>
      )}
      {src&&(
        // eslint-disable-next-line @next/next/no-img-element -- proxied, auth-gated, not a static asset
        <img src={src} alt="" onLoad={()=>setLoaded(true)} onError={()=>setSrc(null)}
          style={{position:"absolute",inset:0,width:"100%",height:"100%",objectFit:"cover",opacity:loaded?1:0,transition:"opacity .4s ease"}} />
      )}
      {/* Real photographs vary wildly; a scrim keeps anything laid over them readable. */}
      {loaded&&<div style={{position:"absolute",inset:0,background:"linear-gradient(180deg,rgba(13,27,51,0) 50%,rgba(13,27,51,.5) 100%)"}} />}
    </div>
  );
}

const VendorChip = ({vendorId,small}) => {
  const {vendors=[]} = useLive();
  const v = vendors.find(v=>v.id===vendorId);
  return (
    <div style={{display:"flex",alignItems:"center",gap:5,background:"#FAF8F4",padding:small?"3px 8px 3px 4px":"4px 10px 4px 5px",borderRadius:20,border:"1px solid #E5E1D8"}}>
      <VendorAvatar v={v} size={small?16:20} />
      <span style={{fontSize:small?10:11,color:"#5A5F72",fontWeight:500}}>{v?v.name:"Unassigned"}</span>
    </div>
  );
};

// ── ROLE SWITCHER SHEET ───────────────────────────────────────────────────────
const RoleSwitcherSheet = ({role,setRole,onClose}) => (
  <>
    <div onClick={onClose} style={{position:"absolute",inset:0,background:"rgba(10,15,30,0.5)",backdropFilter:"blur(3px)",WebkitBackdropFilter:"blur(3px)",zIndex:50,borderRadius:36}} />
    <div className="fl-sheet" style={{position:"absolute",bottom:0,left:0,right:0,background:"#fff",borderRadius:"24px 24px 0 0",zIndex:51,paddingBottom:28,boxShadow:"0 -12px 48px rgba(10,15,30,0.25)"}}>
      <div style={{display:"flex",justifyContent:"center",padding:"12px 0 4px"}}>
        <div style={{width:40,height:5,borderRadius:3,background:"#D6DAE1"}} />
      </div>
      <div style={{padding:"6px 20px 14px",borderBottom:`1px solid ${C.border}`,marginBottom:4}}>
        <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint}}>Switch view</div>
      </div>
      {Object.values(ROLES).map(r => {
        const active = r.key===role;
        return (
          <div key={r.key} onClick={()=>{setRole(r.key);onClose();}} style={{display:"flex",alignItems:"center",gap:14,padding:"13px 20px",background:active?C.primaryLight:"transparent",borderLeft:active?`3px solid ${C.primary}`:"3px solid transparent",cursor:"pointer"}}>
            <div style={{width:44,height:44,borderRadius:"50%",background:active?C.primary:r.color+"22",display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,fontWeight:700,color:active?"#fff":r.color,flexShrink:0}}>{r.init}</div>
            <div style={{flex:1}}>
              <div style={{fontSize:14,fontWeight:600,color:C.text}}>{r.name}</div>
              <div style={{fontSize:12,color:C.muted,marginTop:1}}>{r.sub}</div>
            </div>
            <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:3}}>
              <span style={{fontSize:10,fontWeight:700,padding:"2px 8px",borderRadius:10,background:r.labelBg,color:r.labelText}}>{r.label}</span>
              {active && <span style={{fontSize:10,color:C.primary,fontWeight:600}}>Active ✓</span>}
            </div>
          </div>
        );
      })}
    </div>
  </>
);

// ── APP HEADER (replaces StatusBar everywhere) ────────────────────────────────
// Demo role switching only when NOT running real Supabase logins.
const CAN_SWITCH_ROLES = !(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

const AppHeader = ({role,setRole}) => {
  const [open,setOpen] = useState(false);
  const p = ROLES[role];
  return (
    <>
      <div className="fl-safe-top" style={{background:"#fff",padding:"12px 20px 10px",display:"flex",justifyContent:"space-between",alignItems:"center",borderBottom:`1px solid ${C.border}`,position:"relative",zIndex:10,flexShrink:0}}>
        <span className="fl-faux-status" style={{fontSize:13,fontWeight:600,color:C.text}}>9:41</span>
        <img src="/logo.png" alt="Stephen Fleming Realty" style={{height:26,width:"auto",objectFit:"contain",display:"block"}} />
        <div onClick={()=>CAN_SWITCH_ROLES&&setOpen(true)} style={{display:"flex",alignItems:"center",gap:7,background:p.labelBg,border:`1px solid ${p.labelText}30`,padding:"5px 12px 5px 7px",borderRadius:20,cursor:CAN_SWITCH_ROLES?"pointer":"default",userSelect:"none",boxShadow:"0 1px 3px rgba(16,24,40,0.08)"}}>
          <Avatar size={20} fontSize={9} initial={p.init} color={p.color} roleShown={role} />
          <span style={{fontSize:12,fontWeight:700,color:p.labelText,letterSpacing:".01em"}}>{p.label}</span>
          {CAN_SWITCH_ROLES && <span style={{fontSize:9,color:p.labelText,opacity:.65}}>▾</span>}
        </div>
        <span className="fl-faux-status" style={{fontSize:11,color:C.text}}>●●●● ⬛</span>
      </div>
      {open && CAN_SWITCH_ROLES && <RoleSwitcherSheet role={role} setRole={setRole} onClose={()=>setOpen(false)} />}
    </>
  );
};

// ── NAV BAR ───────────────────────────────────────────────────────────────────
const NavBar = ({active,onNav,role,unread=0}) => {
  const p = ROLES[role];
  const items = [{id:"home",icon:p.homeIcon,label:"Home"},{id:"orders",icon:"wrench",label:"Orders"},{id:"messages",icon:"chat",label:"Messages",badge:unread},{id:"profile",icon:"user",label:"Profile"}];
  return (
    <div className="fl-safe-bottom fl-nav" style={{background:"#fff",borderTop:`1px solid ${C.border}`,boxShadow:"0 -4px 16px rgba(16,24,40,0.05)",display:"grid",gridTemplateColumns:"repeat(4,1fr)",padding:"8px 0 18px",flexShrink:0}}>
      {items.map(it=>{
        const on = active===it.id;
        return (
        // 44px minimum target height per the mobile touch guideline.
        <div key={it.id} onClick={()=>onNav(it.id)} style={{display:"flex",flexDirection:"column",alignItems:"center",gap:4,cursor:"pointer",minHeight:44,justifyContent:"center",paddingTop:2}}>
          {/* Active tab reads through weight + colour, not a second colour system. */}
          <div style={{position:"relative",display:"flex"}}>
            <Icon name={it.icon} size={21} strokeWidth={on?2.1:1.75} style={{color:on?C.primary:C.faint}} />
            {/* Chats with something new in them. */}
            {it.badge>0&&(
              <span style={{position:"absolute",top:-5,right:-9,minWidth:16,height:16,padding:"0 4px",borderRadius:9,background:"#DC2626",color:"#fff",fontSize:9.5,fontWeight:700,display:"flex",alignItems:"center",justifyContent:"center",border:"1.5px solid #fff",boxSizing:"border-box"}}>
                {it.badge>99?"99+":it.badge}
              </span>
            )}
          </div>
          <span style={{fontSize:10,fontWeight:on?700:600,letterSpacing:".01em",color:on?C.primary:C.faint}}>{it.label}</span>
          {on && <div style={{width:4,height:4,borderRadius:"50%",background:C.gold}} />}
        </div>
        );
      })}
    </div>
  );
};

// ── EMPLOYEE HOME ─────────────────────────────────────────────────────────────
function EmployeeHome({me,orders,onNav,onOrder,onMessage,role,setRole}) {
  const urgent=orders.filter(o=>o.status==="urgent");
  const open=orders.filter(o=>["urgent","pending","scheduled"].includes(o.status));
  const done=orders.filter(o=>o.status==="done");
  // Triage list: anything still open, urgent first — with live Buildium statuses
  // "review" is never produced, so filtering on it alone left this empty.
  const attention=[...orders]
    .filter(o=>o.status!=="done")
    .sort((a,b)=>(a.status==="urgent"?0:1)-(b.status==="urgent"?0:1))
    .slice(0,3);
  const today=new Date().toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"});
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"18px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{fontSize:12,color:C.faint,fontWeight:500,marginBottom:2}}>{greeting()} 👋</div>
        <div style={{fontSize:25,fontWeight:600,color:C.text,letterSpacing:"-.005em",fontFamily:C.display,lineHeight:1.15}}>{me?.entity?.name||me?.email||"Employee"}</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:1}}>{[today,me?.entity?.sub].filter(Boolean).join(" · ")}</div>
      </div>
      <div style={{margin:"16px 16px 0",background:"#fff",borderRadius:18,padding:"16px",border:`1px solid ${C.border}`,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:C.faint,marginBottom:10}}>Today's pulse</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
          {[{n:urgent.length,label:"Urgent",...C.urgent},{n:open.length,label:"Open",...C.pending},{n:done.length,label:"Done",...C.done}].map(s=>(
            <div key={s.label} style={{textAlign:"center",padding:"8px 6px",borderRadius:10,background:s.bg,border:`1px solid ${s.border}`}}>
              <div style={{fontSize:26,fontWeight:600,color:s.text,lineHeight:1,fontFamily:C.display}}>{s.n}</div>
              <div style={{fontSize:10,fontWeight:600,color:s.text,marginTop:2}}>{s.label}</div>
            </div>
          ))}
        </div>
      </div>
      <RenewalsCard onOpen={()=>onNav("renewals")} />
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"20px 16px 10px"}}>
        <span style={{fontSize:15,fontWeight:700,color:C.text,letterSpacing:"-.01em"}}>Needs attention</span>
        <span onClick={()=>onNav("orders")} style={{fontSize:12,color:C.primary,fontWeight:600,cursor:"pointer"}}>See all →</span>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:10,padding:"0 16px"}}>
        {attention.map(o=>(
          <div key={o.id} className="fl-rise fl-card" onClick={()=>onOrder(o)} style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,overflow:"hidden",cursor:"pointer",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{padding:"12px 14px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:4}}>
                <div style={{fontSize:13.5,fontWeight:700,color:C.text,flex:1,paddingRight:8,lineHeight:1.3}}>{o.title}</div>
                <Badge status={o.status} />
              </div>
              <div style={{fontSize:11.5,color:C.muted,marginBottom:8}}>{[o.address,o.unit].filter(Boolean).join(" · ")||"Property not linked"}</div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <VendorChip vendorId={o.vendorId} small />
                <span style={{fontSize:11,color:o.vendorId?C.faint:C.primary,fontWeight:o.vendorId?400:600}}>{o.vendorId?"View details":"Assign now"}</span>
              </div>
            </div>
            <div style={{height:3,background:SM[o.status].bar}} />
          </div>
        ))}
      </div>
      <div style={{display:"flex",justifyContent:"space-between",padding:"20px 16px 10px"}}>
        <span style={{fontSize:15,fontWeight:700,color:C.text,letterSpacing:"-.01em"}}>Quick actions</span>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:10,padding:"0 16px 20px"}}>
        {[
          {icon:"wrench",label:"New work order",sub:"Log maintenance",cb:()=>onNav("neworder")},
          {icon:"clipboard",label:"Inspections",sub:"Reports & photos",cb:()=>onNav("inspections")},
          {icon:"pin",label:"Map",sub:"Where the work is",cb:()=>onNav("map")},
          {icon:"users",label:"Message everyone",sub:"Or pick who gets it",cb:()=>onMessage({announce:true})},
          {icon:"chart",label:"Owner report",sub:"Email an owner",cb:()=>onNav("ownerreport")},
          {icon:"envelope",label:"Invite residents",sub:"Roll out the app",cb:()=>onNav("rollout")},
        ].map(q=>(
          <div key={q.label} className="fl-rise fl-card" onClick={q.cb} style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"14px 15px",cursor:"pointer",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{width:38,height:38,borderRadius:12,background:C.goldSoft,border:`1px solid ${C.border}`,display:"flex",alignItems:"center",justifyContent:"center",marginBottom:11}}><Icon name={q.icon} size={19} style={{color:C.primary}} /></div>
            <div style={{fontSize:12.5,fontWeight:700,color:C.text,marginBottom:2}}>{q.label}</div>
            <div style={{fontSize:11,color:C.faint}}>{q.sub}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── RESIDENT HOME ─────────────────────────────────────────────────────────────
// Rent, at the top of the screen and one tap from Buildium's payment form.
//
// Paying happens in Buildium's Resident Center, which already handles it. Taking
// rent here would mean card data and, in the US, likely money-transmitter
// licensing: a lot of exposure to rebuild something that works.
//
// The button is always here, whatever the balance: people pay early, and a
// balance that couldn't be loaded is exactly when someone needs the way in.
// null means "we could not determine it" and is never shown as $0.00, because
// telling somebody in arrears they owe nothing is the worst thing this could do.
function PayCard({balance,email,onMessageOffice}) {
  const owes=Boolean(balance&&balance.total>0);
  return (
    <div style={{margin:"16px 16px 0",background:"#fff",borderRadius:18,padding:"16px",border:`1px solid ${C.border}`,boxShadow:C.shadowSm,flexShrink:0}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:12}}>
        <div style={{minWidth:0}}>
          <div style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:C.faint,marginBottom:4}}>{balance?"Balance due":"Rent"}</div>
          <div style={{fontSize:balance?24:15,fontWeight:700,color:owes?C.urgent.text:C.text,lineHeight:1.15}}>
            {balance?money(balance.total):"Balance not available"}
          </div>
        </div>
        <a href={PAY_URL} target="_blank" rel="noopener noreferrer"
           style={{display:"flex",alignItems:"center",justifyContent:"center",gap:8,background:C.primary,color:"#fff",fontSize:15,fontWeight:700,padding:"0 22px",minHeight:50,borderRadius:14,textDecoration:"none",boxShadow:C.shadowBrand,whiteSpace:"nowrap",cursor:"pointer"}}>
          <Icon name="card" size={18} style={{color:C.gold}} />{owes?"Pay now":"Pay rent"}
        </a>
      </div>
      <div style={{fontSize:11.5,color:C.faint,marginTop:12,lineHeight:1.5}}>
        Opens your secure Resident Center payment page.{email&&<> Sign in with <b style={{overflowWrap:"anywhere"}}>{email}</b>.</>}
        {owes&&balance.over90>0&&" Your balance includes amounts over 90 days old."}
        {" "}Questions? <span onClick={onMessageOffice} role="button" tabIndex={0} onKeyDown={e=>{if(e.key==="Enter")onMessageOffice();}} style={{fontWeight:700,textDecoration:"underline",cursor:"pointer"}}>Message the office</span> or <CallOffice label="call" />.
      </div>
    </div>
  );
}

function ResidentHome({me,api,orders,onOrder,onCreated,onNav,onMessage,submissionsReachOffice=true,balance=null,role,setRole}) {
  // Fell back to the demo resident's name, so a real resident whose Buildium
  // record has no name was greeted as "Sarah M."
  const myName = me?.entity?.name || me?.email || "Resident";
  const firstName = myName.split(" ")[0];
  // Server already scopes to this resident (by Buildium tenant id when available);
  // re-filtering by name here would drop their own orders when the requestor name
  // on the ticket differs from the tenant record (e.g. a middle initial).
  const myOrders = orders;
  const openCount = myOrders.filter(o=>o.status!=="done").length;
  // "Pending assignment" means their signup email isn't linked to a Buildium unit.
  const isLinked = me?.matched !== false && me?.entity?.unit && me.entity.unit !== "Pending assignment";

  const categoryColor = {
    HVAC:"#0D1B33", Plumbing:"#0958D9", Electrical:"#B45309",
    Security:"#B91C1C", General:"#15803D", Appliance:"#6D28D9", Other:"#4A6A80"
  };
  const urgencyMeta = {
    urgent:   {label:"Urgent",    ...C.urgent},
    pending:  {label:"Standard",  ...C.pending},
    scheduled:{label:"Low",       ...C.scheduled},
  };



  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"18px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{fontSize:12,color:C.faint,fontWeight:500,marginBottom:2}}>Hi {firstName} 👋</div>
        <div style={{fontSize:25,fontWeight:600,color:C.text,letterSpacing:"-.005em",fontFamily:C.display,lineHeight:1.15}}>{myName}</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:1}}>{isLinked?[me.entity.unit,me.entity.address].filter(x=>x&&x!=="—"&&x!=="-").join(" · "):"Unit not linked yet"}</div>
      </div>

      {/* Pending-assignment guidance: their email isn't linked to a unit yet. */}
      {!isLinked && (
        <div style={{margin:"16px 16px 0",background:C.pending.bg,border:`1px solid ${C.pending.border}`,borderRadius:16,padding:"14px 16px",display:"flex",gap:12,alignItems:"flex-start"}}>
          <Icon name="info" size={18} style={{color:C.pending.text,marginTop:1}} />
          <div>
            <div style={{fontSize:13,fontWeight:700,color:C.pending.text,marginBottom:3}}>We're still linking your account</div>
            <div style={{fontSize:12,color:C.pending.text,opacity:.9,lineHeight:1.5}}>
              We couldn&apos;t match <b>{me?.email||"your email"}</b> to a home yet. Message the office, or <CallOffice label="call them" />, and they can link it. Until then, please call them about any repair.
            </div>
          </div>
        </div>
      )}

      <PayCard balance={balance} email={isLinked?me?.email:""} onMessageOffice={()=>onMessage&&onMessage({to:"office"})} />

      {/* Lease — only real Buildium values. Anything we don't have shows "—"
          rather than a comforting guess (a resident in arrears must never be
          told their balance is $0.00). */}
      <div style={{margin:"16px 16px 0",background:"#fff",borderRadius:18,padding:"16px",border:`1px solid ${C.border}`,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:C.faint,marginBottom:10}}>My lease</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
          {[
            {label:"Lease ends", val:fmtDate(me?.entity?.leaseEnd)},
            {label:"Rent", val:me?.entity?.rent?`$${Number(me.entity.rent).toLocaleString("en-US")}`:"—"},
            {label:"Status", val:me?.entity?.leaseStatus||"—"},
          ].map(s=>{
            const known=s.val&&s.val!=="—";
            return (
              <div key={s.label} style={{padding:"10px 12px",borderRadius:10,background:known?"#FAF8F4":"#FBFBFC",border:`1px solid ${C.border}`}}>
                <div style={{fontSize:9.5,fontWeight:600,color:C.faint,textTransform:"uppercase",letterSpacing:".06em",marginBottom:3}}>{s.label}</div>
                <div style={{fontSize:13,fontWeight:700,color:known?(s.tone||C.text):C.faint}}>{s.val}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Open requests */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"20px 16px 10px"}}>
        <span style={{fontSize:15,fontWeight:700,color:C.text,letterSpacing:"-.01em"}}>My requests</span>
        <span style={{fontSize:11,color:C.faint}}>{openCount} open{myOrders.length>openCount&&<> · {myOrders.length-openCount} closed</>}</span>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:10,padding:"0 16px"}}>
        {myOrders.map(o=>(
          <div key={o.id} className="fl-rise fl-card" onClick={()=>onOrder(o)} style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,overflow:"hidden",cursor:"pointer",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{padding:"12px 14px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:4}}>
                <div style={{fontSize:13,fontWeight:700,color:C.text,flex:1,paddingRight:8,lineHeight:1.3}}>{o.title}</div>
                <Badge status={o.status} />
              </div>
              <div style={{fontSize:11.5,color:C.muted}}>{o.reported}</div>
            </div>
            <div style={{height:3,background:SM[o.status].bar}} />
          </div>
        ))}
      </div>

      {/* Somewhere else in the portfolio, for a resident thinking about moving.
          Only shown when there is genuinely something to look at. */}
      <div style={{padding:"16px 16px 0"}}>
        <div onClick={()=>onNav&&onNav("available")} className="fl-press fl-card" style={{background:"#fff",borderRadius:18,padding:"14px 16px",cursor:"pointer",display:"flex",alignItems:"center",gap:13,border:`1px solid ${C.border}`,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
          <div style={{width:40,height:40,borderRadius:11,background:C.goldSoft,border:`1px solid ${C.border}`,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><Icon name="building" size={19} style={{color:C.primary}} /></div>
          <div style={{flex:1}}>
            <div style={{fontSize:13.5,fontWeight:700,color:C.text}}>Available rentals</div>
            <div style={{fontSize:11.5,color:C.faint,marginTop:1}}>Homes for rent now, with photos and how to apply</div>
          </div>
          <Icon name="caretRight" size={17} style={{color:C.faint}} />
        </div>
      </div>

      {/* Report an issue — goes straight to the request form. The broker runs
          his own AI receptionist, so this app does not add a second one. */}
      <div style={{padding:"16px 16px 20px"}}>
        <div onClick={()=>onNav && onNav("neworder")} className="fl-press" style={{background:"linear-gradient(135deg,#0D1B33,#2C4A5E)",borderRadius:18,padding:"18px",cursor:"pointer",display:"flex",alignItems:"center",gap:14,boxShadow:C.shadowBrand}}>
          <div style={{width:44,height:44,borderRadius:12,background:"rgba(200,161,90,0.18)",border:"1px solid rgba(200,161,90,0.45)",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><Icon name="wrench" size={21} style={{color:C.gold}} /></div>
          <div style={{flex:1}}>
            <div style={{fontSize:14.5,fontWeight:700,color:"#fff",marginBottom:2}}>Report an issue</div>
            <div style={{fontSize:12,color:"rgba(255,255,255,0.75)"}}>
              {/* Plain text, not a tel: link — the whole card is already a tap
                  target for the request form, and a link inside would fire both. */}
              {me?.entity?.leaseId==null ? `Until your account is linked, call ${OFFICE_PHONE}` : submissionsReachOffice ? "Send a maintenance request to your property manager" : `Log a request here — for anything urgent, call ${OFFICE_PHONE}`}
            </div>
          </div>
          <Icon name="caretRight" size={18} style={{color:"rgba(255,255,255,0.6)"}} />
        </div>
      </div>
      <style>{`@keyframes pulse{0%,100%{opacity:.3}50%{opacity:1}}`}</style>
    </div>
  );
}

// ── OWNER HOME ────────────────────────────────────────────────────────────────
// In place of "none yet" when a list couldn't be read, because the records are
// still there.
const CouldNotLoad = ({what}) => (
  <div style={{background:C.pending.bg,border:`1px solid ${C.pending.border}`,borderRadius:12,padding:"12px 14px",fontSize:12,color:C.pending.text,lineHeight:1.5}}>
    Couldn't load {what} just now. Close the app completely and open it again.
  </div>
);

function OwnerHome({me,inspections=[],inspectionsUnread,balances=[],properties=[],balancesEnabled=true,role,setRole}) {
  // Previously these defaulted to the seeded demo portfolio and fell back to it
  // whenever the real list was empty, so an owner with nothing yet was shown
  // three invented buildings and their invented revenue as if they owned them.
  const props=Array.isArray(properties)?properties:[];
  const totalUnits=props.reduce((n,p)=>n+(p.units||0),0);
  const totalOcc=props.reduce((n,p)=>n+(p.occupied||0),0);
  const totalOrders=props.reduce((n,p)=>n+(p.openOrders||0),0);
  const totalUrgent=props.reduce((n,p)=>n+(p.urgentOrders||0),0);
  // monthlyRev arrives as a formatted string ("$13,699") from both mock and live.
  const money=s=>Number(String(s||"").replace(/[^0-9.]/g,""))||0;
  const totalRev=props.reduce((n,p)=>n+money(p.monthlyRev),0);
  const totalOwed=balances.reduce((n,r)=>n+r.balance,0);
  const owingCount=balances.filter(r=>r.balance>0).length;
  const fmt=n=>"$"+n.toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
  // Large real portfolios: show the busiest properties first, cap the list.
  const LIST_CAP=25;
  const listed=props.slice().sort((a,b)=>(b.openOrders||0)-(a.openOrders||0)).slice(0,LIST_CAP);
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"18px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{fontSize:12,color:C.faint,fontWeight:500,marginBottom:2}}>{greeting()} 👋</div>
        {/* Was hardcoded to the demo owner, so every real owner was greeted by
            somebody else's name. */}
        <div style={{fontSize:25,fontWeight:600,color:C.text,letterSpacing:"-.005em",fontFamily:C.display,lineHeight:1.15}}>{me?.entity?.name||me?.email||"Owner"}</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:1}}>Portfolio Owner · {props.length} {props.length===1?"Property":"Properties"}</div>
      </div>
      <div style={{margin:"16px 16px 0",background:"#fff",borderRadius:18,padding:"16px",border:`1px solid ${C.border}`,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:C.faint,marginBottom:10}}>Portfolio overview</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr 1fr",gap:6}}>
          {[{n:totalUnits,label:"Units",bg:"#EEF0FD",border:"#C7CCF7",text:"#3730A3"},{n:`${totalOcc}/${totalUnits}`,label:"Occupied",bg:"#F0FDF4",border:"#BBF7D0",text:"#15803D"},{n:totalOrders,label:"Open WOs",bg:"#FFF7ED",border:"#FED7AA",text:"#C2410C"},{n:totalUrgent,label:"Urgent",bg:"#FEF2F2",border:"#FECACA",text:"#B91C1C"}].map(s=>(
            <div key={s.label} style={{textAlign:"center",padding:"8px 4px",borderRadius:10,background:s.bg,border:`1px solid ${s.border}`}}>
              <div style={{fontSize:16,fontWeight:700,color:s.text,lineHeight:1}}>{s.n}</div>
              <div style={{fontSize:9,fontWeight:600,color:s.text,marginTop:2,lineHeight:1.2}}>{s.label}</div>
            </div>
          ))}
        </div>
        <div style={{marginTop:10,padding:"10px 12px",borderRadius:10,background:"#F0FDF4",border:"1px solid #BBF7D0",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
          <span style={{fontSize:11.5,fontWeight:600,color:"#065F46"}}>Monthly revenue</span>
          <span style={{fontSize:15,fontWeight:700,color:"#065F46"}}>${totalRev.toLocaleString("en-US")}</span>
        </div>
      </div>
      {/* Resident balances. Buildium's lease ledger isn't mapped, so live mode
          has nothing truthful to put here. Rendering an empty table instead
          would read as "every resident is paid up", which is worse than saying
          nothing — an owner could act on it. */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"20px 16px 10px"}}>
        <span style={{fontSize:15,fontWeight:700,color:C.text,letterSpacing:"-.01em"}}>Resident balances</span>
        {balancesEnabled&&<span style={{fontSize:11,color:C.faint}}>{owingCount} of {balances.length} owing</span>}
      </div>
      {!balancesEnabled ? (
        <div style={{margin:"0 16px",background:C.pending.bg,border:`1px solid ${C.pending.border}`,borderRadius:16,padding:"13px 15px",display:"flex",gap:10,alignItems:"flex-start"}}>
          <Icon name="info" size={17} style={{color:C.pending.text,marginTop:1,flexShrink:0}} />
          <div style={{fontSize:11.5,color:C.pending.text,lineHeight:1.5}}>
            Rent balances aren&apos;t connected to the accounting system yet, so none are shown here. For a current rent roll, <CallOffice />.
          </div>
        </div>
      ) : (
      <div style={{margin:"0 16px",flexShrink:0,background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,overflow:"hidden",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{padding:"12px 14px",display:"flex",justifyContent:"space-between",alignItems:"center",background:totalOwed>0?"#FEF2F2":"#F0FDF4",borderBottom:`1px solid ${C.border}`}}>
          <span style={{fontSize:11.5,fontWeight:700,color:totalOwed>0?C.urgent.text:C.done.text}}>Total outstanding</span>
          <span style={{fontSize:16,fontWeight:800,letterSpacing:"-.01em",color:totalOwed>0?C.urgent.text:C.done.text}}>{fmt(totalOwed)}</span>
        </div>
        {balances.map((r,i)=>(
          <div key={i} style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"11px 14px",borderBottom:i<balances.length-1?`1px solid ${C.border}`:"none"}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:13,fontWeight:600,color:C.text}}>{r.resident}</div>
              <div style={{fontSize:11,color:C.faint,marginTop:1}}>{r.property} · {r.unit}</div>
            </div>
            <div style={{display:"flex",alignItems:"center",gap:8,flexShrink:0}}>
              <span style={{fontSize:13,fontWeight:700,color:r.balance>0?C.urgent.text:C.done.text}}>{fmt(r.balance)}</span>
              <span style={{fontSize:9,fontWeight:700,letterSpacing:".04em",textTransform:"uppercase",padding:"2px 7px",borderRadius:10,background:r.balance>0?C.urgent.bg:C.done.bg,color:r.balance>0?C.urgent.text:C.done.text,border:`1px solid ${r.balance>0?C.urgent.border:C.done.border}`}}>{r.balance>0?"Owing":"Current"}</span>
            </div>
          </div>
        ))}
      </div>
      )}

      {/* Completed inspections — read-only for owner */}
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"20px 16px 10px"}}>
        <span style={{fontSize:15,fontWeight:700,color:C.text,letterSpacing:"-.01em"}}>Inspections</span>
        <span style={{fontSize:11,color:C.faint}}>View only</span>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:10,padding:"0 16px"}}>
        {inspectionsUnread&&<CouldNotLoad what="the inspections" />}
        {!inspectionsUnread&&inspections.length===0&&(
          <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"16px",textAlign:"center"}}>
            <div style={{fontSize:12.5,fontWeight:600,color:C.text,marginBottom:3}}>No inspections yet</div>
            <div style={{fontSize:11.5,color:C.faint,lineHeight:1.5}}>Completed reports will appear here once Stephen Fleming Realty files one.</div>
          </div>
        )}
        {inspections.map(ins=>(
          <div key={ins.id} style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"13px 14px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8}}>
              <div>
                <div style={{fontSize:13.5,fontWeight:700,color:C.text}}>{ins.property}</div>
                <div style={{fontSize:11,color:C.muted,marginTop:2}}>{ins.scope} · {ins.by}</div>
              </div>
              <span style={{fontSize:9,fontWeight:700,letterSpacing:".04em",textTransform:"uppercase",padding:"3px 8px",borderRadius:10,background:C.done.bg,color:C.done.text,border:`1px solid ${C.done.border}`}}>Completed</span>
            </div>
            <div style={{display:"flex",gap:6}}>
              <div style={{flex:1,padding:"7px 10px",borderRadius:8,background:"#FAF8F4",border:`1px solid ${C.border}`}}>
                <div style={{fontSize:9,color:C.faint,fontWeight:600,textTransform:"uppercase",letterSpacing:".05em",marginBottom:2}}>Completed</div>
                <div style={{fontSize:12,fontWeight:700,color:C.text}}>{fmtDate(ins.date)}</div>
                <div style={{fontSize:10,color:C.done.text,fontWeight:600,marginTop:1}}>{ins.passed} passed · {ins.failed} flagged</div>
              </div>
              <div style={{flex:1,padding:"7px 10px",borderRadius:8,background:"#FAF8F4",border:`1px solid ${C.border}`}}>
                <div style={{fontSize:9,color:C.faint,fontWeight:600,textTransform:"uppercase",letterSpacing:".05em",marginBottom:2}}>Next scheduled</div>
                <div style={{fontSize:12,fontWeight:700,color:C.text}}>{fmtDate(ins.nextDate)}</div>
                <div style={{fontSize:10,color:C.faint,marginTop:1}}>Managed by Fleming</div>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"20px 16px 10px"}}>
        <span style={{fontSize:15,fontWeight:700,color:C.text,letterSpacing:"-.01em"}}>My properties</span>
        {props.length>listed.length&&<span style={{fontSize:11,color:C.faint}}>Top {listed.length} of {props.length}</span>}
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:10,padding:"0 16px 20px"}}>
        {listed.length===0&&(
          <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"16px",textAlign:"center"}}>
            <div style={{fontSize:12.5,fontWeight:600,color:C.text,marginBottom:3}}>No properties linked yet</div>
            <div style={{fontSize:11.5,color:C.faint,lineHeight:1.5}}>Your account isn&apos;t linked to a property in the office system yet. Stephen Fleming Realty can connect it.</div>
          </div>
        )}
        {listed.map(p=>(
          <div key={p.id} className="fl-rise" style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,overflow:"hidden",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <PropertyPhoto propertyId={p.id} name={p.name} height={104} />
            <div style={{padding:"13px 14px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:8}}>
                <div>
                  <div style={{fontSize:14,fontWeight:700,color:C.text}}>{p.name}</div>
                  <div style={{fontSize:11.5,color:C.muted,marginTop:2}}>{p.occupied}/{p.units} units · {p.monthlyRev}/mo</div>
                </div>
                {p.urgentOrders>0&&<span style={{fontSize:10,fontWeight:700,padding:"3px 8px",borderRadius:20,background:C.urgent.bg,color:C.urgent.text,border:`1px solid ${C.urgent.border}`}}>{p.urgentOrders} urgent</span>}
              </div>
              <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:6}}>
                <div style={{padding:"7px 10px",borderRadius:8,background:"#FAF8F4",border:`1px solid ${C.border}`}}>
                  <div style={{fontSize:9.5,color:C.faint,fontWeight:600,textTransform:"uppercase",letterSpacing:".06em",marginBottom:2}}>Open orders</div>
                  <div style={{fontSize:13,fontWeight:700,color:p.openOrders>0?C.pending.text:C.done.text}}>{p.openOrders}</div>
                </div>
                <div style={{padding:"7px 10px",borderRadius:8,background:"#FAF8F4",border:`1px solid ${C.border}`}}>
                  <div style={{fontSize:9.5,color:C.faint,fontWeight:600,textTransform:"uppercase",letterSpacing:".06em",marginBottom:2}}>Next inspection</div>
                  <div style={{fontSize:12,fontWeight:700,color:C.text}}>{p.nextInspection}</div>
                </div>
              </div>
            </div>
            <div style={{height:3,background:p.urgentOrders>0?C.urgent.bar:C.done.bar}} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── ORDERS LIST ───────────────────────────────────────────────────────────────
function OrdersScreen({me,orders,filter,setFilter,q,setQ,scrollRef,onOrder,onNav,onNewOrder,onInspection,role,setRole}) {
  // Back from a job, the list opens where it was left.
  const box=useRef(null);
  useEffect(()=>{ box.current.scrollTop=scrollRef.current; },[scrollRef]);
  // The server already scopes orders to this user's role/identity (by Buildium
  // tenant id for residents). Re-filtering by name here would drop correctly
  // scoped orders whose requestor name differs from the tenant record.
  const scoped=orders;
  // The server sends every open job but only the newest 75 finished ones, and
  // the search only looks through what was sent. A resident's are never cut.
  const capped=role!=="resident"&&scoped.filter(o=>o.status==="done").length>=75;
  const needle=q.trim().toLowerCase();
  const visible=needle
    ? scoped.filter(o=>[o.id,o.title,o.address,o.unit,o.category,o.residentName].filter(Boolean).join(" ").toLowerCase().includes(needle))
    : scoped;
  const counts={all:visible.length,urgent:visible.filter(o=>o.status==="urgent").length,pending:visible.filter(o=>o.status==="pending").length,scheduled:visible.filter(o=>o.status==="scheduled").length,review:visible.filter(o=>o.status==="review").length,done:visible.filter(o=>o.status==="done").length};
  const filtered=filter==="all"?visible:visible.filter(o=>o.status===filter);
  const sections=[{key:"urgent",label:"Urgent"},{key:"pending",label:"Open"},{key:"scheduled",label:"Scheduled"},{key:"review",label:"Awaiting review"},{key:"done",label:"Completed"}];
  return (
    <div ref={box} onScroll={e=>{scrollRef.current=e.currentTarget.scrollTop;}} style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 12px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:10}}>
          <span className="fl-tap" onClick={()=>onNav("home")} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer"}}>← Home</span>
          <span style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Work Orders</span>
          {/* The server takes new work orders from staff and residents only. */}
          {["employee","resident"].includes(role)&&<button onClick={onNewOrder} style={{background:C.primary,color:"#fff",fontSize:12,fontWeight:700,padding:"6px 12px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit"}}>+ New</button>}
          {role==="owner"&&<span style={{fontSize:12,color:C.faint}}>View only</span>}
          {!["employee","resident","owner"].includes(role)&&<span style={{width:52}} />}
        </div>
        <div style={{display:"flex",alignItems:"center",gap:8,background:"#FAF8F4",border:`1px solid ${C.border}`,borderRadius:12,padding:"10px 13px"}}>
          <Icon name="search" size={16} style={{color:C.faint}} />
          <input
            value={q}
            onChange={e=>setQ(e.target.value)}
            placeholder="Search address, unit, resident, WO#…"
            style={{border:"none",background:"transparent",fontSize:13,color:C.text,width:"100%",outline:"none",fontFamily:"inherit"}}
          />
          {q&&<span onClick={()=>setQ("")} style={{fontSize:14,color:C.faint,cursor:"pointer",padding:"0 2px",lineHeight:1}}>✕</span>}
        </div>
        {needle&&<div style={{fontSize:11.5,color:C.muted,marginTop:8}}>{visible.length} {visible.length===1?"match":"matches"} for “{q.trim()}”</div>}
      </div>
      <div style={{display:"flex",gap:6,padding:"10px 16px 6px",overflowX:"auto",flexShrink:0}}>
        {[["all","All"],["urgent","Urgent"],["pending","Open"],["scheduled","Sched."],["review","Review"],["done","Done"]].map(([k,l])=>(
          <div key={k} onClick={()=>setFilter(k)} style={{fontSize:11.5,fontWeight:700,padding:"6px 12px",borderRadius:20,cursor:"pointer",whiteSpace:"nowrap",display:"flex",alignItems:"center",gap:4,border:filter===k?`1px solid ${C.primary}`:`1px solid ${C.border}`,background:filter===k?C.primary:"#fff",color:filter===k?"#fff":C.muted,boxShadow:filter===k?"0 2px 8px rgba(13,27,51,0.25)":"none"}}>
            {l} <span style={{fontSize:10,padding:"1px 5px",borderRadius:8,background:filter===k?"rgba(255,255,255,0.25)":"#EDEBE7",color:filter===k?"#fff":C.primary}}>{counts[k]}</span>
          </div>
        ))}
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:10,padding:"4px 16px 20px"}}>
        {/* Headings only while showing everything. Once a chip is selected the
            whole list is already that one status, so repeating it as a heading
            above the results stated the same thing twice — the duplication that
            made this screen feel like two lists. */}
        {(filter==="all"?sections:[{key:filter,label:null}]).map(sec=>{
          const items=filter==="all"?filtered.filter(o=>o.status===sec.key):filtered;
          if(!items.length) return null;
          return (
            <div key={sec.key}>
              {sec.label&&<div style={{padding:"8px 0 4px"}}><span style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:C.faint}}>{sec.label}</span></div>}
              {items.map(o=>(
                <div key={o.id} className="fl-rise fl-card" onClick={()=>onOrder(o)} style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,overflow:"hidden",cursor:"pointer",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)",marginBottom:10}}>
                  <div style={{padding:"12px 14px"}}>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:3}}>
                      <span style={{fontSize:10,fontWeight:600,color:C.faint,letterSpacing:".04em"}}>{o.id}</span>
                      <Badge status={o.status} />
                    </div>
                    <div style={{fontSize:13.5,fontWeight:700,color:C.text,marginBottom:3,lineHeight:1.3}}>{o.title}</div>
                    <div style={{fontSize:11.5,color:C.muted,marginBottom:8}}>{[o.address,o.unit,o.reported].filter(Boolean).join(" · ")}</div>
                    <div style={{display:"flex",justifyContent:"space-between"}}>
                      <VendorChip vendorId={o.vendorId} small />
                      <span style={{fontSize:11,color:C.faint}}>{o.category}</span>
                    </div>
                  </div>
                  <div style={{height:3,background:SM[o.status].bar}} />
                </div>
              ))}
            </div>
          );
        })}

        {filtered.length===0&&(
          <div style={{textAlign:"center",padding:"36px 20px"}}>
            <div style={{display:"flex",justifyContent:"center",marginBottom:12,color:C.faint}}><Icon name={needle?"search":"tray"} size={30} strokeWidth={1.6} /></div>
            <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>
              {needle?"No matching work orders":"Nothing here yet"}
            </div>
            <div style={{fontSize:12.5,color:C.muted,lineHeight:1.5,maxWidth:250,margin:"0 auto"}}>
              {needle
                ? <>Nothing matches “{q.trim()}”{filter!=="all"&&<> in <b>{SM[filter]?.label||filter}</b></>}. Try an address, unit, resident name, or WO number.{capped&&` Older finished jobs aren't searched here.${role==="employee"?" Look for those in Buildium.":""}`}</>
                : filter!=="all"
                ? <>No orders with status <b>{SM[filter]?.label||filter}</b> right now.</>
                : role==="resident"
                ? "You haven't submitted any maintenance requests yet."
                : "No work orders to show."}
            </div>
            {(needle||filter!=="all")&&(
              <button onClick={()=>{setQ("");setFilter("all");}} style={{marginTop:14,background:C.primaryLight,color:C.primary,fontSize:12.5,fontWeight:700,padding:"9px 16px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit"}}>Clear filters</button>
            )}
          </div>
        )}

        {filtered.length>0&&role!=="resident"&&(
          <div style={{textAlign:"center",fontSize:11,color:C.faint,padding:"6px 0 2px",lineHeight:1.5}}>
            Showing {filtered.length} of {scoped.length} work order{scoped.length===1?"":"s"}
            {capped&&<><br/>Older finished jobs aren&apos;t shown here.{role==="employee"&&" Look for those in Buildium."}</>}
          </div>
        )}
      </div>
    </div>
  );
}

// ── CHAT ABOUT A JOB ─────────────────────────────────────────────────────────
// Start a chat about this job with the people on it.
//
// Staff see whether the resident and the contractor have the app at all; a
// button that opens a chat with somebody who will never see it is worse than
// the phone number. Everyone else reaches the office, with the job named for
// them so nobody has to ask which one it is.
function OrderChat({order,role,vendor,onMessage}) {
  const [people,setPeople]=useState(null);
  const staff=role==="employee";
  useEffect(()=>{
    if(!staff) return;
    let alive=true;
    const q=new URLSearchParams({order:"1"});
    if(order.residentId!=null) q.set("tenantId",order.residentId);
    if(order.residentName) q.set("residentName",order.residentName);
    if(vendor?.id!=null) q.set("vendorId",vendor.id);
    fetch(`/api/messages/people?${q}`,{cache:"no-store"}).then(r=>r.ok?r.json():null)
      .then(j=>{ if(alive) setPeople(j||{}); }).catch(()=>{ if(alive) setPeople({}); });
    return ()=>{alive=false;};
  },[staff,order.id,order.residentId,order.residentName,vendor?.id]);

  const draft=aboutJob(order);
  const btn=(key,label,target)=>(
    <button key={key} onClick={()=>onMessage({...target,draft})} style={{width:"100%",display:"flex",alignItems:"center",justifyContent:"center",gap:8,minHeight:44,background:"#fff",color:C.primary,fontSize:13,fontWeight:700,padding:"10px 14px",borderRadius:12,border:`1.5px solid ${C.primary}`,cursor:"pointer",fontFamily:"inherit"}}>
      <Icon name="chat" size={16} />{label}
    </button>
  );
  const buttons=staff
    ? [people?.resident&&btn("r",`Message ${people.resident.name}`,{to:people.resident.id}),
       people?.vendor&&btn("v",`Message ${people.vendor.name}`,{to:people.vendor.id})].filter(Boolean)
    : [btn("o","Message the office about this",{to:"office"})];
  const away=staff&&people?[order.residentName&&!people.resident&&order.residentName,vendor&&!people.vendor&&vendor.name].filter(Boolean):[];
  if(staff&&!people) return null;
  if(!buttons.length&&!away.length) return null;
  return (
    <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:C.shadowSm,display:"flex",flexDirection:"column",gap:8}}>
      <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint}}>Messages</div>
      {buttons}
      {away.length>0&&<div style={{fontSize:11.5,color:C.faint,lineHeight:1.5}}>{away.join(" and ")} {away.length===1?"isn't":"aren't"} on the app yet.{vendor&&!people.vendor&&vendor.phone?<> Call {vendor.name} on <a href={`tel:${String(vendor.phone).replace(/[^\d+]/g,"")}`} style={{color:"inherit",fontWeight:700}}>{vendor.phone}</a>.</>:null}</div>}
    </div>
  );
}

// ── DETAIL ────────────────────────────────────────────────────────────────────
function DetailScreen({order,orders,setOrders,onUpdateOrder,onBack,backLabel,onAssign,onMessage,role,setRole}) {
  const {vendors=[],syncs=true,notificationsEnabled=true,vendorVisible=true,assignsInBuildium=true}=useLive();
  const [notified,setNotified]=useState(false);
  const [ownerNotified,setOwnerNotified]=useState(false);
  const [completionNotified,setCompletionNotified]=useState(false);
  const [schedulingRequested,setSchedulingRequested]=useState(false);
  // Always read the live row, not the object captured when the card was tapped,
  // so status changes made on this screen are reflected everywhere.
  const cur=orders.find(o=>o.id===order.id)||order;
  // From `cur`, not the captured `order`: assigning a contractor and coming back
  // here otherwise still showed the previous one, which is exactly the moment
  // somebody assigns a second time.
  const vendor=vendors.find(v=>v.id===cur.vendorId);
  // The contractor's proof, from whichever of three shapes is in hand: the
  // server sends `completionPhotos`, the optimistic local patch sets
  // `photoAdded` to the same array, and a job closed before photos could be
  // plural holds one path there. Deduped, so the overlap shows once.
  const proofPhotos=[...new Set([cur?.completionPhotos,cur?.photoAdded].flat().filter(Boolean))];
  const apply=(patch)=> onUpdateOrder ? onUpdateOrder(order.id,patch) : setOrders(prev=>prev.map(o=>o.id===order.id?{...o,...patch}:o));
  // Closing a job does not notify anybody — there is no mechanism that does. In
  // demo mode the timeline shows the steps a finished system would have; in live
  // mode they are not shown at all, rather than ticked by a flag nothing backs.
  const markDone=()=>{apply({status:"done"});if(notificationsEnabled){setOwnerNotified(true);setCompletionNotified(true);}};
  const [showComplete,setShowComplete]=useState(false);
  const [photoAdded,setPhotoAdded]=useState([]); // storage paths once uploaded
  const [completionNote,setCompletionNote]=useState("");
  // The resident's number, fetched only when somebody asks for it. The server
  // decides whether this caller may have it; this just reports what came back.
  const [contact,setContact]=useState(null);
  const [contactState,setContactState]=useState(null); // null | "loading" | "ok" | message
  const loadContact=async()=>{
    if(contactState==="loading") return;
    setContactState("loading");
    try{
      const r=await fetch(`/api/buildium/orders/${order.id}/contact`,{cache:"no-store"});
      const j=await r.json().catch(()=>({}));
      if(!r.ok){ setContactState(j.error||"Couldn't load the resident's details."); return; }
      if(!j.contact){ setContactState(j.note||"No resident is recorded against this job."); return; }
      setContact(j.contact); setContactState("ok");
    }catch(e){ setContactState("Couldn't load the resident's details."); }
  };
  // At least one photo and a written note; both are what the office signs off on.
  const canComplete=photoAdded.length>0&&completionNote.trim().length>0;
  const vendorComplete=async()=>{
    setShowComplete(false);
    const res=await apply({status:"review",vendorCompleted:true,completionNote,photoAdded});
    // If nothing was stored the job is still open, so put the form back as it
    // was filled in. Once some of it is in, the job is in review and this is
    // never drawn.
    if(res?.warning) setShowComplete(true);
  };
  const employeeClose=()=>{apply({status:"done"});if(notificationsEnabled){setOwnerNotified(true);setCompletionNotified(true);}};
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      {/* The building this is about. Staff and owners only: other roles can't
          read the photo endpoint, and a resident already knows their own home. */}
      {order.propertyId!=null&&["employee","owner"].includes(role)&&(
        <PropertyPhoto propertyId={order.propertyId} name={order.address} height={92} />
      )}
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:8}}>
          <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer"}}>← {backLabel}</span>
          <Badge status={cur?.status||order.status} />
        </div>
        <div style={{fontSize:10,fontWeight:600,color:C.faint,letterSpacing:".04em",marginBottom:4}}>{order.id} · {order.category}</div>
        <div style={{fontSize:21,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display,lineHeight:1.3,marginBottom:4}}>{order.title}</div>
        <div style={{fontSize:12.5,color:C.muted}}>{[order.address,order.unit].filter(Boolean).join(" · ")||"Property not linked"}</div>
      </div>
      <div style={{padding:"14px 16px",display:"flex",flexDirection:"column",gap:10}}>
        {/* What actually reaches Buildium depends on two separate switches, so
            this says which. An employee who believes the office record was
            updated when it wasn't is the failure this whole app is built to
            avoid — and "some of it saved" is a state worth naming, not hiding. */}
        {(!syncs||!assignsInBuildium)&&role!=="resident"&&(
          <div style={{display:"flex",gap:10,alignItems:"flex-start",background:C.pending.bg,border:`1px solid ${C.pending.border}`,borderRadius:14,padding:"11px 13px"}}>
            <Icon name="warning" size={17} style={{color:C.pending.text,marginTop:1}} />
            <div style={{fontSize:11.5,color:C.pending.text,lineHeight:1.5}}>
              {!syncs
                ? <><b>Viewing live Buildium data.</b> Changes you make here (assigning, closing, notes) stay on this device — they don&apos;t write back to Buildium yet.</>
                : <><b>Status changes and notes save to Buildium.</b> Assigning a contractor doesn&apos;t yet — record that in Buildium as well.</>}
            </div>
          </div>
        )}
        <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
          <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Issue notes</div>
          {/* Real Buildium descriptions are long free text with newlines. */}
          <div style={{fontSize:13,color:C.text,lineHeight:1.5,whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{cur?.notes||order.notes||"No description provided."}</div>
        </div>
        {/* The resident's pictures of the problem. Stored by us, not Buildium,
            and merged onto the order server-side; only roles allowed to see
            them can resolve the paths. */}
        {(cur?.photos||order.photos||[]).length>0&&(
          <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:8}}>Photos of the problem</div>
            <div style={{display:"flex",flexDirection:"column",gap:10}}>
              {(cur?.photos||order.photos).map((path)=><StoredPhoto key={path} path={path} />)}
            </div>
          </div>
        )}
        {order.residentName&&(
          <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:8}}>Resident</div>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <div style={{width:34,height:34,borderRadius:"50%",background:C.primaryLight,display:"flex",alignItems:"center",justifyContent:"center",fontSize:13,fontWeight:700,color:C.primary}}>{order.residentName[0]}</div>
                <div><div style={{fontSize:13,fontWeight:600,color:C.text}}>{order.residentName}</div><div style={{fontSize:11,color:C.faint}}>{order.unit}</div></div>
              </div>
              {role==="employee"&&(notificationsEnabled
                ? <button onClick={()=>setNotified(true)} style={{background:notified?C.done.bg:C.primaryLight,color:notified?C.done.text:C.primary,fontSize:12,fontWeight:700,padding:"7px 14px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit"}}>{notified?"✓ Notified":"Notify"}</button>
                : null
              )}
            </div>

            {/* Reaching the resident directly, for the people who actually turn
                up. Fetched on tap rather than shipped with every order: the
                number is only needed by whoever is about to ring it. */}
            {["employee","vendor"].includes(role)&&(
              <div style={{marginTop:10,paddingTop:10,borderTop:`1px solid ${C.border}`}}>
                {!contact&&(
                  <span className="fl-tap" onClick={loadContact}
                    style={{fontSize:12,fontWeight:700,color:C.primary,cursor:contactState==="loading"?"default":"pointer",display:"inline-flex",alignItems:"center",gap:6,minHeight:40}}>
                    <Icon name="phone" size={14} />{contactState==="loading"?"Looking up…":"Show contact details"}
                  </span>
                )}
                {contactState&&contactState!=="loading"&&contactState!=="ok"&&(
                  <div style={{fontSize:11,color:C.faint,lineHeight:1.45}}>{contactState}</div>
                )}
                {contact&&(
                  <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
                    {contact.tel
                      ? <a href={`tel:${contact.tel}`} style={{display:"inline-flex",alignItems:"center",gap:6,minHeight:40,padding:"9px 14px",borderRadius:20,background:C.primary,color:"#fff",fontSize:12.5,fontWeight:700,textDecoration:"none"}}>
                          <Icon name="phone" size={14} style={{color:"#fff"}} />{contact.phone}
                        </a>
                      : <span style={{fontSize:11.5,color:C.faint}}>No phone number on file for this resident.</span>}
                    {contact.email&&(
                      <a href={`mailto:${contact.email}`} style={{display:"inline-flex",alignItems:"center",gap:6,minHeight:40,padding:"9px 14px",borderRadius:20,background:"#fff",color:C.primary,border:`1px solid ${C.border}`,fontSize:12.5,fontWeight:700,textDecoration:"none"}}>
                        <Icon name="envelope" size={14} />Email
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        <OrderChat order={order} role={role} vendor={vendorVisible?vendor:null} onMessage={onMessage} />
        {/* Can whoever attends let themselves in, and what do they need to know
            first. Only shown to the people who actually turn up. There is no
            invoice or amount beside it on purpose: this account never fills
            those fields, so the panel would always be empty and a "$0.00" would
            read as "this job was free". */}
        {["employee","vendor"].includes(role)&&(order.entryAllowed||order.entryNotes)&&(()=>{
          const allowed=String(order.entryAllowed||"").toLowerCase();
          const tone = allowed==="yes" ? C.done : allowed==="no" ? C.urgent : C.pending;
          const label = allowed==="yes" ? "Entry permitted"
                      : allowed==="no"  ? "Do not enter unaccompanied"
                      : "Entry permission not confirmed";
          return (
            <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
              <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:8}}>Access</div>
              <div style={{display:"flex",alignItems:"center",gap:8,padding:"9px 12px",borderRadius:10,background:tone.bg,border:`1px solid ${tone.border}`,marginBottom:order.entryNotes?10:0}}>
                <Icon name={allowed==="yes"?"check":"warning"} size={16} style={{color:tone.text,flexShrink:0}} />
                <span style={{fontSize:12.5,fontWeight:700,color:tone.text}}>{label}</span>
              </div>
              {order.entryNotes&&(
                // Buildium stores these as free text with newlines, e.g.
                // "Pets on Property: Yes\nTenant Entry Notes: call me first".
                <div style={{fontSize:12.5,color:C.text,lineHeight:1.55,whiteSpace:"pre-wrap",overflowWrap:"anywhere",background:"#FAF8F4",border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px"}}>{order.entryNotes}</div>
              )}
            </div>
          );
        })()}

        {/* Roles that aren't given the assignment stay silent about it. Saying
            "Not yet assigned" to a resident whose job already has a contractor
            booked would be a claim the app can't back. */}
        {vendorVisible&&(
        <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
          <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:8}}>Vendor</div>
          {vendor?(
            <div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:12}}>
                <div style={{display:"flex",alignItems:"center",gap:8}}>
                  <VendorAvatar v={vendor} size={34} />
                  <div><div style={{fontSize:13,fontWeight:600,color:C.text}}>{vendor.name}</div><div style={{fontSize:11,color:C.faint}}>{vendor.specialty}</div></div>
                </div>
                {role==="employee"&&<button onClick={()=>onAssign(cur)} style={{background:C.primaryLight,color:C.primary,fontSize:12,fontWeight:700,padding:"7px 14px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit"}}>Change</button>}
              </div>
            </div>
          ):(
            role==="employee"
              ?<button onClick={()=>onAssign(cur)} style={{width:"100%",background:C.primary,color:"#fff",fontSize:13,fontWeight:700,padding:"12px",borderRadius:12,border:"none",cursor:"pointer",fontFamily:"inherit",boxShadow:"0 2px 10px rgba(13,27,51,0.28)"}}>+ Assign a vendor</button>
              :<div style={{fontSize:13,color:C.muted}}>Not yet assigned</div>
          )}
        </div>
        )}
        <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
          <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:10}}>Timeline</div>
          {/* Every step here has to correspond to something the system actually
              knows happened. Three of them used to be ticked by local state that
              no email was ever sent behind, and "Work completed by vendor" was
              ticked by any close at all — so an employee closing a job nobody
              had attended produced a record saying a contractor had completed
              the work. The notification steps now appear only where a
              notification mechanism exists at all. */}
          {[
            {label:"Reported",done:true,time:order.reported},
            {label:"Work order created",done:true,time:order.reported},
            // Omitted rather than shown unticked for roles that aren't told who
            // is on the job — an unticked step reads as "nobody assigned yet".
            vendorVisible&&{label:"Vendor assigned",done:!!vendor,time:vendor?"Assigned":null},
            notificationsEnabled&&{label:"Resident notified",done:notified,time:notified?"Just now":null},
            // Only the vendor's own completion submission proves this.
            {label:"Work completed by vendor",done:!!cur?.vendorCompleted,time:cur?.vendorCompleted?(proofPhotos.length?`With ${proofPhotos.length} photo${proofPhotos.length===1?"":"s"}`:"Submitted"):null},
            // Buildium folds cancelled in with completed and closed, so this
            // cannot claim who closed it or why.
            {label:"Closed",done:cur?.status==="done",time:null},
            notificationsEnabled&&{label:"Resident notified of completion",done:completionNotified,time:completionNotified?"Just now":null},
            notificationsEnabled&&{label:"Owner notified",done:ownerNotified,time:ownerNotified?"Just now":null},
          ].filter(Boolean).map((step,i,arr)=>(
            <div key={i} style={{display:"flex",gap:10,alignItems:"flex-start",marginBottom:i<arr.length-1?10:0}}>
              <div style={{display:"flex",flexDirection:"column",alignItems:"center",flexShrink:0}}>
                <div style={{width:18,height:18,borderRadius:"50%",background:step.done?C.primary:C.border,display:"flex",alignItems:"center",justifyContent:"center"}}>
                  {step.done&&<span style={{fontSize:9,color:"#fff",fontWeight:700}}>✓</span>}
                </div>
                {i<arr.length-1&&<div style={{width:2,height:14,background:C.border,borderRadius:1,marginTop:2}} />}
              </div>
              <div style={{paddingTop:1}}>
                <div style={{fontSize:12.5,fontWeight:step.done?600:400,color:step.done?C.text:C.faint}}>{step.label}</div>
                {step.time&&<div style={{fontSize:11,color:C.faint}}>{step.time}</div>}
              </div>
            </div>
          ))}
        </div>
        {/* Completion proof — shown once vendor has completed */}
        {cur?.vendorCompleted&&(
          <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:10}}>Completion proof from vendor</div>
            {/* The real uploaded photos, each fetched through a signed URL. */}
            {proofPhotos.length>0&&(
              <div style={{display:"flex",flexDirection:"column",gap:10,marginBottom:10}}>
                {proofPhotos.map((path)=><StoredPhoto key={path} path={path} />)}
              </div>
            )}
            {cur.completionNote&&<div style={{fontSize:12.5,color:C.text,lineHeight:1.5,background:"#FAF8F4",padding:"10px 12px",borderRadius:8,border:`1px solid ${C.border}`}}>{cur.completionNote}</div>}
          </div>
        )}

        {/* VENDOR view: sort out a time with the office.
            This was a button that set a local flag and then told a real
            contractor "Stephen Fleming Realty will reach out to coordinate a
            time." Nothing was sent and nobody was going to reach out. There is
            no scheduling channel to build on here, so it does the one thing that
            genuinely works from a phone. */}
        {role==="vendor"&&cur?.status!=="done"&&(
          <a href={`tel:${OFFICE_PHONE_TEL}`} style={{width:"100%",background:"#fff",color:C.primary,fontSize:13.5,fontWeight:700,padding:"13px",borderRadius:14,border:`1.5px solid ${C.primary}`,cursor:"pointer",fontFamily:"inherit",display:"flex",alignItems:"center",justifyContent:"center",gap:8,textDecoration:"none",boxSizing:"border-box"}}>
            <Icon name="calendar" size={17} />Call the office to schedule · {OFFICE_PHONE}
          </a>
        )}

        {/* VENDOR view: complete the job */}
        {role==="vendor"&&cur?.status!=="done"&&cur?.status!=="review"&&(
          !showComplete?(
            <button onClick={()=>setShowComplete(true)} style={{width:"100%",background:C.primary,color:"#fff",fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:"none",cursor:"pointer",fontFamily:"inherit",boxShadow:"0 2px 10px rgba(13,27,51,0.28)"}}>✓ Mark work complete</button>
          ):(
            <div style={{background:"#fff",borderRadius:14,border:`2px solid ${C.primary}`,padding:"14px"}}>
              <div style={{fontSize:13,fontWeight:700,color:C.text,marginBottom:10}}>Complete this work order</div>
              <div style={{fontSize:11,fontWeight:600,color:C.faint,marginBottom:6,textTransform:"uppercase",letterSpacing:".05em"}}>Photos of completed work <span style={{color:C.urgent.text}}>*</span></div>
              <div style={{marginBottom:12}}>
                <PhotoCapture
                  kind="completion"
                  label="Show the completed work"
                  multiple
                  value={photoAdded}
                  onChange={(paths)=>setPhotoAdded(paths||[])}
                />
              </div>
              <div style={{fontSize:11,fontWeight:600,color:C.faint,marginBottom:6,textTransform:"uppercase",letterSpacing:".05em"}}>Work details <span style={{color:C.urgent.text}}>*</span></div>
              <textarea value={completionNote} onChange={e=>setCompletionNote(e.target.value)} placeholder="Describe what was done..." rows={2} style={{width:"100%",border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px",fontSize:13,fontFamily:"inherit",color:C.text,outline:"none",resize:"none",boxSizing:"border-box",marginBottom:12}} />
              <div style={{display:"flex",gap:8}}>
                <button onClick={()=>setShowComplete(false)} style={{flex:1,background:"#FAF8F4",color:C.muted,fontSize:13,fontWeight:600,padding:"11px",borderRadius:10,border:`1px solid ${C.border}`,cursor:"pointer",fontFamily:"inherit"}}>Cancel</button>
                <button onClick={vendorComplete} disabled={!canComplete} style={{flex:2,background:canComplete?C.primary:"#E5E1D8",color:canComplete?"#fff":C.faint,fontSize:13,fontWeight:700,padding:"11px",borderRadius:10,border:"none",cursor:canComplete?"pointer":"default",fontFamily:"inherit"}}>Submit completion</button>
              </div>
            </div>
          )
        )}

        {/* EMPLOYEE view: close out after vendor completed */}
        {role==="employee"&&cur?.status==="review"&&(
          <button onClick={employeeClose} style={{width:"100%",background:C.done.bg,color:C.done.text,fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:`1px solid ${C.done.border}`,cursor:"pointer",fontFamily:"inherit"}}>{notificationsEnabled?"✓ Approve & close — notify owner":"✓ Approve & close"}</button>
        )}

        {/* EMPLOYEE view: manual close if no vendor flow */}
        {role==="employee"&&cur?.status!=="done"&&cur?.status!=="review"&&(
          <button onClick={markDone} style={{width:"100%",background:"#FAF8F4",color:C.muted,fontSize:13,fontWeight:600,padding:"12px",borderRadius:14,border:`1px solid ${C.border}`,cursor:"pointer",fontFamily:"inherit"}}>Close without vendor completion</button>
        )}

        {/* Vendor waiting on employee */}
        {role==="vendor"&&cur?.status==="review"&&(
          <div style={{textAlign:"center",padding:"12px",background:C.review.bg,borderRadius:14,border:`1px solid ${C.review.border}`}}>
            <div style={{fontSize:14,fontWeight:700,color:C.review.text}}>✓ Submitted for review</div>
            <div style={{fontSize:11.5,color:C.review.text,marginTop:3,opacity:.8}}>Awaiting employee approval</div>
          </div>
        )}

        {cur?.status==="done"&&(
          <div style={{textAlign:"center",padding:"12px",background:C.done.bg,borderRadius:14,border:`1px solid ${C.done.border}`}}>
            {/* Buildium's Completed, Closed and Cancelled all arrive here, so
                this can only say the job is no longer open. And nothing notifies
                anyone on close — that line was asserting an email that has never
                existed. */}
            <div style={{fontSize:14,fontWeight:700,color:C.done.text}}>✓ Closed</div>
            <div style={{fontSize:11.5,color:C.done.text,marginTop:3,opacity:.8}}>
              {notificationsEnabled?"Resident & owner have been notified":"No longer open. Nobody is emailed automatically on close."}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// Goes back by itself after a confirmation has been read, unless the person has
// already left: a timer that outlived its screen pulled them out of wherever
// they had gone next. The screen can also close before the timer is even set,
// while a request is still out.
function useLeaveTimer(onBack) {
  const timer=useRef(null), open=useRef(false);
  useEffect(()=>{ open.current=true; return ()=>{ open.current=false; clearTimeout(timer.current); }; },[]);
  return (ms)=>{ if(open.current) timer.current=setTimeout(()=>onBack(),ms); };
}

// ── ASSIGN VENDOR ─────────────────────────────────────────────────────────────
function AssignScreen({order,orders,setOrders,onUpdateOrder,onBack,role,setRole}) {
  // assignsInBuildium is deliberately NOT the same flag as `syncs`. Submitting a
  // request writes a task; assigning a contractor writes a work order, which is
  // the one thing Buildium can email an outsider about, so it has its own switch.
  // Reading `syncs` here would have claimed the contractor was booked in Buildium
  // the moment request-writes went on, which is a different switch entirely.
  const {vendors=[],assignsInBuildium=true}=useLive();
  const [selected,setSelected]=useState(order.vendorId);
  const [confirmed,setConfirmed]=useState(false);
  const [vq,setVq]=useState("");
  const vNeedle=vq.trim().toLowerCase();
  const shownVendors=(vNeedle
    ? vendors.filter(v=>[v.name,v.specialty,v.location].filter(Boolean).join(" ").toLowerCase().includes(vNeedle))
    : vendors
  ).slice(0,40);
  // "Resident notified automatically" used to be printed whatever happened, and
  // nothing was ever sent. Now the assignment actually emails the resident and
  // the employee, and the screen reports what really went out — including when
  // the resident has no address on file, which is true of 91 of them.
  const [notifyState,setNotifyState]=useState(null); // null | "sending" | {ok,residentReached,error}
  const [saveError,setSaveError]=useState("");
  const [saving,setSaving]=useState(false);
  const leave=useLeaveTimer(onBack);
  const confirm=async()=>{
    if(saving) return;
    setSaveError("");
    // Wait for the server before saying "assigned" and before emailing anyone.
    // Announcing it first and checking after is how a resident gets told a
    // contractor is coming for a job nobody was actually given.
    if(onUpdateOrder){
      setSaving(true);
      const res=await onUpdateOrder(order.id,{vendorId:selected});
      setSaving(false);
      if(res&&res.ok===false){ setSaveError(res.error||"That assignment wasn't saved."); return; }
    } else {
      setOrders(prev=>prev.map(o=>o.id===order.id?{...o,vendorId:selected}:o));
    }
    setConfirmed(true);
    setNotifyState("sending");
    try{
      // Say who was actually picked. Left to itself the route reads the vendor on
      // Buildium's existing work order, which is the previous contractor.
      const r=await fetch("/api/notify/assignment",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({orderId:order.id,vendorId:selected})});
      const j=await r.json().catch(()=>({}));
      setNotifyState(r.ok?{ok:true,residentReached:Boolean(j.residentReached)}:{ok:false,error:j.error||`Couldn't send (${r.status})`});
    }catch(e){ setNotifyState({ok:false,error:e.message}); }
    leave(4200);
  };
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← Back</span>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Assign vendor</div>
        <div style={{fontSize:12.5,color:C.muted,marginTop:2,overflowWrap:"anywhere"}}>{order.title} · {order.unit}</div>
      </div>
      {/* Real rosters run to 100+ vendors, so this needs a filter to be usable. */}
      <div style={{padding:"12px 16px 0"}}>
        <div style={{display:"flex",alignItems:"center",gap:8,background:"#FAF8F4",border:`1px solid ${C.border}`,borderRadius:12,padding:"10px 13px"}}>
          <Icon name="search" size={16} style={{color:C.faint}} />
          <input value={vq} onChange={e=>setVq(e.target.value)} placeholder={`Search ${vendors.length} vendors…`} style={{border:"none",background:"transparent",fontSize:13,color:C.text,width:"100%",outline:"none",fontFamily:"inherit"}} />
          {vq&&<span onClick={()=>setVq("")} style={{fontSize:14,color:C.faint,cursor:"pointer",lineHeight:1}}>✕</span>}
        </div>
      </div>
      <div style={{padding:"12px 16px",display:"flex",flexDirection:"column",gap:8}}>
        {shownVendors.map(v=>(
          <div key={v.id} className="fl-rise" onClick={()=>setSelected(v.id)} style={{background:"#fff",borderRadius:16,border:selected===v.id?`2px solid ${C.primary}`:`1px solid ${C.border}`,padding:"14px 15px",cursor:"pointer",display:"flex",alignItems:"center",gap:12,transition:"border-color .15s ease, box-shadow .15s ease",boxShadow:selected===v.id?"0 0 0 4px rgba(13,27,51,0.10)":"0 1px 2px rgba(16,24,40,0.04)"}}>
            <VendorAvatar v={v} size={44} />
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:13.5,fontWeight:700,color:C.text,marginBottom:2}}>{v.name}</div>
              {v.specialty&&<div style={{fontSize:11,color:C.muted,marginBottom:2}}>{v.specialty}</div>}
              <div style={{display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
                {v.location&&<span style={{fontSize:10,color:C.faint,display:"inline-flex",alignItems:"center",gap:3}}><Icon name="pin" size={11} />{v.location}</span>}
                {v.phone&&<span style={{fontSize:10,color:C.faint}}>{v.phone}</span>}
              </div>
            </div>
            {selected===v.id&&<div style={{width:22,height:22,borderRadius:"50%",background:C.primary,display:"flex",alignItems:"center",justifyContent:"center",fontSize:11,color:"#fff",fontWeight:700,flexShrink:0}}>✓</div>}
          </div>
        ))}
        {shownVendors.length===0&&<div style={{textAlign:"center",padding:"26px 16px",fontSize:12.5,color:C.muted}}>No vendors match “{vq.trim()}”.</div>}
        {!vq&&vendors.length>shownVendors.length&&<div style={{textAlign:"center",fontSize:11,color:C.faint,padding:"2px 0 4px"}}>Showing {shownVendors.length} of {vendors.length} — search to narrow</div>}
        {selected&&!confirmed&&(
          <button onClick={confirm} disabled={saving} style={{width:"100%",background:saving?"#E5E1D8":C.primary,color:saving?C.faint:"#fff",fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:"none",cursor:saving?"default":"pointer",fontFamily:"inherit",boxShadow:saving?"none":"0 2px 10px rgba(13,27,51,0.28)",marginTop:6}}>
            {saving?"Assigning…":`Assign ${vendors.find(v=>v.id===selected)?.name}`}
          </button>
        )}
        {saveError&&!confirmed&&(
          <div style={{display:"flex",gap:8,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
            <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>Not assigned. {saveError}</span>
          </div>
        )}
        {confirmed&&(
          <div style={{padding:"14px",background:C.done.bg,borderRadius:14,border:`1px solid ${C.done.border}`}}>
            <div style={{fontSize:14,fontWeight:700,color:C.done.text,textAlign:"center"}}>✓ Vendor assigned</div>
            <div style={{fontSize:12,color:C.done.text,opacity:.9,marginTop:5,textAlign:"center",lineHeight:1.5}}>
              {!assignsInBuildium&&"Recorded in this app and emailed out — but not written into Buildium, so add it there too. "}
              {notifyState==="sending"&&"Sending notifications…"}
              {notifyState&&notifyState!=="sending"&&notifyState.ok&&(
                notifyState.residentReached
                  ? "The resident and you have both been emailed."
                  : "You've been emailed. The resident has no email on file, so they could not be told — call them."
              )}
            </div>
            {notifyState&&notifyState!=="sending"&&!notifyState.ok&&(
              <div style={{marginTop:8,display:"flex",gap:8,alignItems:"flex-start",padding:"10px 12px",borderRadius:10,background:"#FEF2F2",border:"1px solid #FECACA"}}>
                <Icon name="warning" size={15} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
                <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>
                  The assignment saved, but nobody was notified: {notifyState.error}
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── MESSAGES ──────────────────────────────────────────────────────────────────
// Two things that used to be confused for one:
//   Chats     people on the app talking to each other, and announcements.
//   Requests  the history Buildium keeps on each maintenance job. Read only.
//
// Who may talk to whom is decided on the server (lib/messages/index.js). These
// screens only draw what they are given.
const OFFICE_NAME = "Stephen Fleming Realty";

const msgFetch = async (path, body) => {
  const r = await fetch(`/api/messages${path}`, body
    ? {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}
    : {cache:"no-store"});
  const j = await r.json().catch(()=>({}));
  if (!r.ok) throw new Error(j.error||"Couldn't reach the app just now. Check your connection.");
  return j;
};
// randomUUID only exists on https and localhost; getRandomValues is everywhere.
const newId = () => window.crypto.randomUUID ? window.crypto.randomUUID()
  : "10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(c^(window.crypto.getRandomValues(new Uint8Array(1))[0]&(15>>(c/4)))).toString(16));

const sameDay = (a,b) => a.toDateString()===b.toDateString();
const clock = (d) => d.toLocaleTimeString("en-US",{hour:"numeric",minute:"2-digit"});
const whenShort = (iso) => {
  const d=new Date(iso), n=new Date();
  if(sameDay(d,n)) return clock(d);
  if(n-d<6*864e5) return d.toLocaleDateString("en-US",{weekday:"short"});
  return d.toLocaleDateString("en-US",{month:"short",day:"numeric"});
};
const dayLabel = (iso) => {
  const d=new Date(iso), n=new Date(), y=new Date(n);
  y.setDate(y.getDate()-1); // not 24 hours: the day the clocks change is 23 or 25
  return sameDay(d,n)?"Today":sameDay(d,y)?"Yesterday":d.toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric"});
};

// Runs `fn` now and every `ms`, but only while the app is on screen: a phone in
// a pocket shouldn't be asking for messages all night.
function usePolling(fn, ms, on=true) {
  const ref=useRef(fn); ref.current=fn;
  useEffect(()=>{
    if(!on) return;
    const go=()=>{ if(document.visibilityState==="visible") ref.current(); };
    go();
    const t=setInterval(go,ms);
    document.addEventListener("visibilitychange",go);
    return ()=>{clearInterval(t);document.removeEventListener("visibilitychange",go);};
  },[ms,on]);
}

// Fit the app above a phone's keyboard while somebody is typing in a chat.
//
// An iPhone lays its keyboard over the page and slides the whole page up, which
// takes the name of who you're writing to off the top. Shrinking the app to the
// space that's left keeps the name, the last messages and the box all on screen.
function useKeyboardFit() {
  useEffect(()=>{
    const vv=window.visualViewport, root=document.documentElement;
    if(!vv) return;
    let full=vv.height;
    const clear=()=>{ root.style.removeProperty("--fl-vh"); delete root.dataset.keyboard; };
    const fit=()=>{
      const typing=document.activeElement?.tagName==="TEXTAREA";
      if(!typing) full=vv.height;   // also follows the phone being turned round
      if(typing&&full-vv.height>120){
        root.style.setProperty("--fl-vh",`${Math.round(vv.height)}px`);
        root.dataset.keyboard="up";
        window.scrollTo(0,0);
      } else clear();
    };
    vv.addEventListener("resize",fit);
    return ()=>{ vv.removeEventListener("resize",fit); clear(); };
  },[]);
}

const ChatFace = ({role,name,size=42}) => role==="office"
  ? <div style={{width:size,height:size,borderRadius:"50%",background:C.primary,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><Icon name="building" size={size*.5} style={{color:C.gold}} /></div>
  : <div style={{width:size,height:size,borderRadius:"50%",background:(ROLES[role]||ROLES.resident).labelBg,color:(ROLES[role]||ROLES.resident).labelText,display:"flex",alignItems:"center",justifyContent:"center",fontSize:size*.38,fontWeight:700,flexShrink:0}}>{(name||"?").trim()[0]?.toUpperCase()||"?"}</div>;

const ErrorNote = ({children}) => (
  <div role="alert" style={{display:"flex",gap:9,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA",flexShrink:0}}>
    <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
    <span style={{fontSize:12,color:"#B91C1C",lineHeight:1.45}}>{children}</span>
  </div>
);
const Overline = ({children,style}) => <div style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:C.faint,...style}}>{children}</div>;
const primaryBtn = (on=true) => ({width:"100%",minHeight:48,background:on?C.primary:"#E5E1D8",color:on?"#fff":C.faint,fontSize:14,fontWeight:700,padding:"12px 14px",borderRadius:14,border:"none",cursor:on?"pointer":"default",fontFamily:"inherit"});
const plainBtn = {width:"100%",minHeight:48,background:"#fff",color:C.primary,fontSize:13.5,fontWeight:700,padding:"12px 14px",borderRadius:14,border:`1.5px solid ${C.border}`,cursor:"pointer",fontFamily:"inherit"};
const rowBtn = {display:"flex",alignItems:"center",gap:12,width:"100%",textAlign:"left",background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"12px 14px",cursor:"pointer",fontFamily:"inherit",color:C.text,boxShadow:C.shadowSm,flexShrink:0};

// The bar every message screen opens with. `top` when nothing sits above it.
const MsgBar = ({back,onBack,title,top,children}) => (
  <div className={top?"fl-safe-top":undefined} style={{background:"#fff",padding:"10px 16px 12px",borderBottom:`1px solid ${C.border}`,flexShrink:0}}>
    <button onClick={onBack} style={{background:"none",border:"none",padding:"6px 10px 6px 0",minHeight:40,fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",fontFamily:"inherit"}}>← {back}</button>
    {title&&<div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>{title}</div>}
    {children}
  </div>
);

const SearchBox = ({value,onChange,placeholder}) => (
  <div style={{display:"flex",alignItems:"center",gap:9,background:C.sunken,border:`1px solid ${C.border}`,borderRadius:12,padding:"0 12px"}}>
    <Icon name="search" size={16} style={{color:C.faint}} />
    {/* 16px: anything smaller and an iPhone zooms the whole app in. */}
    <input value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
      style={{flex:1,minWidth:0,border:"none",background:"transparent",outline:"none",fontSize:16,padding:"11px 0",fontFamily:"inherit",color:C.text}} />
  </div>
);
const matches = (p,q) => `${p.name} ${p.sub}`.toLowerCase().includes(q.trim().toLowerCase());

// Offered where it matters: to someone waiting for a reply. Hidden once it's on,
// and in the iPhone app until the server can really send there.
function NotifyNudge() {
  const [show,setShow]=useState(false);
  const [error,setError]=useState("");
  useEffect(()=>{
    let alive=true;
    (async()=>{
      try{
        const {pushState,offOnThisDevice}=await import("@/lib/pushClient");
        const st=pushState(),off=await offOnThisDevice();
        if(!["off","native"].includes(st)||off==="chosen") return;
        const j=await (await fetch("/api/push/subscribe")).json();
        if(alive&&j.configured&&(!j.devices||off)&&(st==="off"||j.iphoneReady)) setShow(true);
      }catch{}
    })();
    return ()=>{alive=false;};
  },[]);
  if(!show) return null;
  const on=async()=>{ setError(""); const m=await import("@/lib/pushClient"); const r=await m.enablePush(); if(r?.error) setError(r.error); else setShow(false); };
  return (
    <button onClick={on} style={{...rowBtn,background:C.goldSoft,boxShadow:"none"}}>
      <Icon name="bell" size={20} style={{color:C.primary}} />
      <span style={{flex:1,fontSize:12.5,lineHeight:1.45}}>{error||<><b>Turn on notifications</b> so you don&apos;t miss a reply.</>}</span>
    </button>
  );
}

function MessagesScreen({orders=[],onNav,role,setRole,seen=[],markSeen=()=>{},target,onTargetUsed=()=>{},backRef,onUnread=()=>{}}) {
  const [view,setView]=useState({name:"list"});
  const [tab,setTab]=useState("chats");
  const [box,setBox]=useState(null);
  const [error,setError]=useState("");

  const load=useCallback(async()=>{
    try{ const j=await msgFetch(""); setBox(j); setError(""); onUnread(j.unread); }
    catch(e){ setError(e.message); }
  },[onUnread]);
  usePolling(load,15000,view.name==="list");

  // Sent here from somewhere else: a notification, a job, the announcement tile.
  useEffect(()=>{
    if(!target) return;
    setTab("chats");
    setView(target.announce?{name:"announce"}:{name:"thread",key:newId(),...target});
    onTargetUsed();
  },[target,onTargetUsed]);

  const recount=useCallback(()=>{ msgFetch("?count=1").then(j=>onUnread(j.unread)).catch(()=>{}); },[onUnread]);
  const list=useCallback(()=>setView({name:"list"}),[]);
  // Android's Back button steps out of a chat before it leaves the screen.
  useEffect(()=>{
    if(!backRef) return;
    backRef.current=view.name==="list"?null:list;
    return ()=>{backRef.current=null;};
  },[view.name,backRef,list]);

  const open=(t)=>setView({name:"thread",viewKey:newId(),...t});

  if(view.name==="thread") return <ChatThread key={view.viewKey||view.key} conversation={view.conversation} to={view.to} draft={view.draft} onBack={list} onRead={recount} />;
  if(view.name==="new") return <NewChat box={box} onBack={list} onOpen={open} onChanged={load} />;
  if(view.name==="announce") return <Announce onBack={list} />;
  if(view.name==="job") return <JobHistory order={view.order} role={role} onBack={list} onAsk={()=>open({to:"office",draft:aboutJob(view.order)})} />;

  const chats=box?.conversations||[];
  const office=chats.find(c=>c.role==="office");
  const people=chats.filter(c=>c!==office);
  const staff=role==="employee";
  const tabBtn=(id,label,n)=>(
    <button key={id} role="tab" aria-selected={tab===id} onClick={()=>setTab(id)} style={{flex:1,minHeight:42,borderRadius:10,border:"none",background:tab===id?"#fff":"transparent",color:tab===id?C.text:C.faint,fontSize:13,fontWeight:700,cursor:"pointer",fontFamily:"inherit",boxShadow:tab===id?C.shadowSm:"none"}}>
      {label}{n>0&&<span style={{marginLeft:7,background:"#DC2626",color:"#fff",fontSize:10,borderRadius:9,padding:"2px 6px"}}>{n}</span>}
    </button>
  );

  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <MsgBar back="Home" onBack={()=>onNav("home")} title="Messages">
        {orders.length>0&&(
          <div role="tablist" style={{display:"flex",gap:4,background:C.bg,borderRadius:12,padding:4,marginTop:12}}>
            {tabBtn("chats","Chats",box?.unread||0)}
            {tabBtn("jobs","Request history")}
          </div>
        )}
      </MsgBar>

      {tab==="jobs"&&orders.length>0
        ? <JobList orders={orders} seen={seen} onOpen={(o)=>{markSeen(o.id);setView({name:"job",order:o});}} />
        : (
        <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:10}}>
          {error&&<ErrorNote>{error}</ErrorNote>}
          {!box&&!error&&<div style={{fontSize:12.5,color:C.faint,textAlign:"center",padding:"24px 0"}}>Loading your messages…</div>}
          {box&&<>
            <div style={{display:"flex",gap:10,flexShrink:0}}>
              <button onClick={()=>setView({name:"new"})} style={{...(box.canAnnounce?plainBtn:primaryBtn()),width:"auto",flex:1,display:"flex",alignItems:"center",justifyContent:"center",gap:8}}><Icon name="plus" size={16} />New chat</button>
              {box.canAnnounce&&<button onClick={()=>setView({name:"announce"})} style={{...primaryBtn(),width:"auto",flex:"1 1 0",minWidth:0,padding:"12px 8px",whiteSpace:"nowrap",display:"flex",alignItems:"center",justifyContent:"center",gap:8}}><Icon name="users" size={17} style={{color:C.gold}} />Mass message</button>}
            </div>
            <NotifyNudge />
            {box.canBeFindable&&box.findable===null&&<FindableCard name={box.myShortName} onDone={load} />}

            {/* Always there, even before the first word, because it is the one
                chat everybody can count on being answered. */}
            {(!staff||office)&&<ChatRow c={office||{title:OFFICE_NAME,role:"office",preview:"Ask the office anything"}} onOpen={()=>open(office?{conversation:office.id}:{to:"office"})} />}
            {people.map(c=><ChatRow key={c.id} c={c} onOpen={()=>open({conversation:c.id})} />)}
            {staff&&!chats.length&&(
              <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"20px",textAlign:"center"}}>
                <div style={{fontSize:13,fontWeight:600,color:C.text,marginBottom:4}}>No chats yet</div>
                <div style={{fontSize:12,color:C.faint,lineHeight:1.5}}>When someone messages the office, it shows up here for all staff.</div>
              </div>
            )}

            {box.announcements.length>0&&<>
              <Overline style={{padding:"12px 0 0"}}>Mass messages sent</Overline>
              {box.announcements.map(a=>(
                <div key={a.id} style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"12px 14px",flexShrink:0}}>
                  <div style={{display:"flex",justifyContent:"space-between",gap:10,fontSize:12,color:C.faint,marginBottom:5}}>
                    <span><b style={{color:C.text}}>{a.audience}</b> · {a.recipients} {a.recipients===1?"person":"people"}</span><span style={{whiteSpace:"nowrap"}}>{whenShort(a.at)}</span>
                  </div>
                  <div style={{fontSize:13,color:C.text,lineHeight:1.45,display:"-webkit-box",WebkitLineClamp:2,WebkitBoxOrient:"vertical",overflow:"hidden",overflowWrap:"anywhere"}}>{a.body}</div>
                  <div style={{fontSize:11.5,color:C.faint,marginTop:5}}>From {a.by} · {a.notified} notified · {a.emailed} emailed</div>
                </div>
              ))}
            </>}
          </>}
        </div>
      )}
    </div>
  );
}

const aboutJob = (o) => `About "${o.title}"${o.unit?` (${o.unit})`:""}: `;

const ellipsis = {overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap"};
const ChatRow = ({c,onOpen}) => (
  <button onClick={onOpen} className="fl-card" style={rowBtn}>
    <ChatFace role={c.role} name={c.title} />
    <span style={{flex:1,minWidth:0}}>
      <span style={{display:"flex",justifyContent:"space-between",gap:8,alignItems:"baseline"}}>
        <span style={{fontSize:14,fontWeight:700,...ellipsis}}>{c.title}</span>
        {c.at&&<span style={{fontSize:11,color:C.faint,flexShrink:0}}>{whenShort(c.at)}</span>}
      </span>
      {c.role!=="office"&&c.sub&&<span style={{display:"block",fontSize:11.5,color:C.faint,marginTop:1,...ellipsis}}>{c.sub}</span>}
      <span style={{display:"flex",alignItems:"center",gap:8,marginTop:3}}>
        <span style={{flex:1,minWidth:0,fontSize:12.5,color:c.unread?C.text:C.faint,fontWeight:c.unread?700:400,...ellipsis}}>{c.blocked?"Blocked":<>{c.mine?"You: ":""}{c.preview}</>}</span>
        {c.unread&&<span role="img" aria-label="Unread" style={{width:10,height:10,borderRadius:"50%",background:"#DC2626",flexShrink:0}} />}
      </span>
    </span>
  </button>
);

// Asked once, before anybody else on the app can see this person is here.
function FindableCard({name,onDone}) {
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const pick=async(findable)=>{ setBusy(true); setError(""); try{ await msgFetch("/settings",{findable}); await onDone(); }catch(e){ setError(e.message); setBusy(false); } };
  return (
    <div style={{background:"#fff",borderRadius:16,border:`1px solid ${C.gold}`,padding:"14px 16px",flexShrink:0}}>
      <div style={{fontSize:14,fontWeight:700,color:C.text,marginBottom:4}}>Chat with other people on the app?</div>
      <div style={{fontSize:12.5,color:C.muted,lineHeight:1.5,marginBottom:12}}>
        Residents, owners and contractors who also say yes can find you as <b>{name}</b> and message you. Your address, email and phone number stay hidden. You can message the office either way.
      </div>
      {error&&<div style={{marginBottom:10}}><ErrorNote>{error}</ErrorNote></div>}
      <div style={{display:"flex",gap:10}}>
        <button disabled={busy} onClick={()=>pick(false)} style={plainBtn}>No thanks</button>
        <button disabled={busy} onClick={()=>pick(true)} style={primaryBtn(!busy)}>Yes, turn it on</button>
      </div>
    </div>
  );
}

function ChatThread({conversation,to,draft="",onBack,onRead=()=>{}}) {
  const [conv,setConv]=useState(null);
  const [id,setId]=useState(conversation||null);
  const [msgs,setMsgs]=useState([]);
  const [text,setText]=useState(draft);
  const [error,setError]=useState("");
  const [picked,setPicked]=useState(null);     // the message whose "Report" is showing
  const [asking,setAsking]=useState(false);    // confirming a block
  const [note,setNote]=useState("");
  const scroller=useRef(null), box=useRef(null), stuck=useRef(true);
  // The newest message the SERVER has handed over. Not the newest on screen:
  // one of ours can be newer than one of theirs we haven't been given yet.
  const upTo=useRef(null);

  const merge=(fresh)=>setMsgs(prev=>{
    const got=new Map(fresh.map(m=>[m.id,m]));
    const known=new Set(prev.map(m=>m.id));
    return [...prev.map(m=>got.get(m.id)||m),...fresh.filter(m=>!known.has(m.id))]
      .sort((a,b)=>new Date(a.at)-new Date(b.at));
  });
  const load=async()=>{
    const q=new URLSearchParams(id?{conversation:id}:{to});
    if(id&&upTo.current) q.set("since",upTo.current);
    try{
      const j=await msgFetch(`/thread?${q}`);
      setConv(j.conversation); if(j.conversation.id) setId(j.conversation.id);
      const newest=j.messages[j.messages.length-1];
      if(newest){
        // Reading it here takes it off the number on the Messages tab.
        if(newest.at!==upTo.current&&j.messages.some(m=>!m.mine)) onRead();
        upTo.current=newest.at; merge(j.messages);
      }
      setError("");
    }catch(e){ setError(e.message); }
  };
  usePolling(load,4000);

  useKeyboardFit();
  // Follow new messages down, unless the reader has scrolled up to look back.
  // The box changing size (the keyboard opening) counts too.
  const toEnd=()=>{ const s=scroller.current; if(s&&stuck.current) s.scrollTop=s.scrollHeight; };
  useEffect(toEnd,[msgs.length]);
  useEffect(()=>{ const o=new ResizeObserver(toEnd); o.observe(scroller.current); return ()=>o.disconnect(); },[]);
  useEffect(()=>{ const b=box.current; if(b){ b.style.height="auto"; b.style.height=Math.min(b.scrollHeight+2,120)+"px"; } },[text,conv]);
  const loaded=conv!==null;
  useEffect(()=>{ if(loaded&&draft&&box.current){ box.current.focus(); box.current.setSelectionRange(draft.length,draft.length); } },[draft,loaded]);

  const deliver=async(m)=>{
    setMsgs(p=>p.map(x=>x.id===m.id?{...x,state:"sending"}:x));
    try{
      const j=await msgFetch("",{...(id?{conversation:id}:{to}),id:m.id,body:m.body});
      setId(j.conversation);
      setMsgs(p=>p.map(x=>x.id===m.id?{...x,at:j.at,state:undefined}:x));
    }catch(e){ setMsgs(p=>p.map(x=>x.id===m.id?{...x,state:"failed",why:e.message}:x)); }
  };
  const canSend=Boolean(text.trim()&&conv&&!conv.closed);
  const send=()=>{
    if(!canSend) return;
    const m={id:newId(),body:text.trim(),at:new Date().toISOString(),mine:true,author:"You",state:"sending"};
    stuck.current=true; setMsgs(p=>[...p,m]); setText(""); deliver(m);
  };
  const onKey=(e)=>{
    // Return sends on a keyboard. On a phone it makes a new line, as in other
    // chat apps, because the send button is right there.
    if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing&&window.matchMedia("(pointer: fine)").matches){ e.preventDefault(); send(); }
  };
  const change=async(body,done)=>{ setPicked(null); setAsking(false); try{ await msgFetch("/settings",body); setNote(done); load(); }catch(e){ setNote(e.message); } };

  return (
    <div style={{flex:1,minHeight:0,display:"flex",flexDirection:"column"}}>
      <div className="fl-safe-top" style={{background:"#fff",padding:"10px 14px",borderBottom:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:10,flexShrink:0}}>
        <button onClick={onBack} aria-label="Back to messages" style={{background:"none",border:"none",width:44,height:44,marginLeft:-10,cursor:"pointer",color:C.primary,display:"flex",alignItems:"center",justifyContent:"center"}}><Icon name="arrowLeft" size={21} /></button>
        {conv&&<ChatFace role={conv.role} name={conv.title} size={36} />}
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:15,fontWeight:700,color:C.text,...ellipsis}}>{conv?.title||""}</div>
          <div style={{fontSize:11.5,color:C.faint,...ellipsis}}>{conv?.sub||""}</div>
        </div>
        {conv?.canBlock&&<button onClick={()=>setAsking(a=>!a)} style={{background:"none",border:"none",minHeight:44,padding:"0 4px",fontSize:12.5,fontWeight:600,color:C.faint,cursor:"pointer",fontFamily:"inherit"}}>{conv.iBlocked?"Unblock":"Block"}</button>}
      </div>
      {asking&&(
        <div style={{background:C.pending.bg,borderBottom:`1px solid ${C.pending.border}`,padding:"12px 16px",flexShrink:0}}>
          <div style={{fontSize:12.5,color:C.text,lineHeight:1.5,marginBottom:10}}>{conv.iBlocked?`Let ${conv.title} message you again?`:`Block ${conv.title}? You won't be able to message each other. We don't tell them.`}</div>
          <div style={{display:"flex",gap:10}}>
            <button onClick={()=>setAsking(false)} style={plainBtn}>Cancel</button>
            <button onClick={()=>change({personId:conv.personId,on:!conv.iBlocked},conv.iBlocked?"Unblocked.":"Blocked.")} style={primaryBtn()}>{conv.iBlocked?"Unblock":"Block"}</button>
          </div>
        </div>
      )}
      <div ref={scroller} onScroll={e=>{const s=e.currentTarget; stuck.current=s.scrollHeight-s.scrollTop-s.clientHeight<60;}} aria-live="polite"
        style={{flex:1,minHeight:0,overflowY:"auto",padding:"14px 14px 10px",display:"flex",flexDirection:"column",gap:4}}>
        {error&&<ErrorNote>{error}</ErrorNote>}
        {!conv&&!error&&<div style={{fontSize:12.5,color:C.faint,textAlign:"center",padding:"24px 0"}}>Loading…</div>}
        {conv&&!msgs.length&&(
          <div style={{textAlign:"center",padding:"36px 24px",color:C.faint,fontSize:13,lineHeight:1.55}}>
            {conv.role==="office"?"Ask about your home, a repair or your account. Anyone in the office can answer.":`This is the start of your chat with ${conv.title.replace(/\.$/,"")}.`}
            {conv.role==="office"&&<div style={{marginTop:8}}>If it&apos;s an emergency, <CallOffice label="call" />.</div>}
          </div>
        )}
        {msgs.map((m,i)=>{
          const prev=msgs[i-1], next=msgs[i+1];
          const newDay=!prev||!sameDay(new Date(prev.at),new Date(m.at));
          const run=(a,b)=>a&&b&&a.author===b.author&&Boolean(a.announcement)===Boolean(b.announcement)&&Math.abs(new Date(b.at)-new Date(a.at))<5*60e3;
          const follows=!newDay&&run(prev,m);
          const reportable=conv?.canReport&&!m.mine&&!m.fromOffice&&conv.kind==="direct"&&conv.role!=="employee";
          return (
            <div key={m.id} style={{display:"flex",flexDirection:"column",alignItems:m.mine?"flex-end":"flex-start",flexShrink:0}}>
              {newDay&&<div style={{alignSelf:"center",fontSize:11,fontWeight:600,color:C.faint,padding:"10px 0 8px"}}>{dayLabel(m.at)}</div>}
              {!follows&&!m.mine&&(conv?.kind==="office"||m.announcement)&&<div style={{fontSize:11,color:C.faint,margin:"8px 0 3px 4px"}}>{m.author}</div>}
              <div onClick={reportable?()=>setPicked(picked===m.id?null:m.id):undefined}
                style={{maxWidth:"84%",marginTop:follows?0:4,padding:"9px 13px",borderRadius:16,borderBottomRightRadius:m.mine?5:16,borderBottomLeftRadius:m.mine?16:5,boxSizing:"border-box",
                  background:m.announcement?C.goldSoft:m.mine?C.primary:"#fff",color:m.mine&&!m.announcement?"#fff":C.text,
                  border:m.announcement?`1px solid ${C.gold}`:m.mine?"1px solid transparent":`1px solid ${C.border}`,fontSize:14.5,lineHeight:1.45,whiteSpace:"pre-wrap",overflowWrap:"anywhere",opacity:m.state==="sending"?.6:1}}>
                {m.announcement&&<div style={{fontSize:10,fontWeight:700,letterSpacing:".1em",textTransform:"uppercase",color:C.goldDeep,marginBottom:4}}>Announcement</div>}
                {m.body}
              </div>
              {m.about&&<div style={{fontSize:11.5,color:C.faint,margin:"4px 4px 0",lineHeight:1.45}}>Reported person: <b style={{color:C.text}}>{m.about.name}</b> · {m.about.sub}</div>}
              {m.state==="failed"
                ? <button onClick={()=>deliver(m)} style={{background:"none",border:"none",padding:"8px 4px",fontSize:12,fontWeight:700,color:"#B91C1C",cursor:"pointer",fontFamily:"inherit",textAlign:"right",maxWidth:"84%"}}>Not sent. {m.why} Tap to try again.</button>
                : !run(m,next)&&<div style={{fontSize:10.5,color:C.faint,margin:"3px 4px 4px"}}>{m.state==="sending"?"Sending…":clock(new Date(m.at))}</div>}
              {picked===m.id&&<button onClick={()=>change({messageId:m.id},"Reported to the office. They'll answer you in your chat with them.")} style={{background:"#fff",border:`1px solid ${C.urgent.border}`,borderRadius:22,minHeight:44,padding:"8px 16px",margin:"0 0 6px",fontSize:12.5,fontWeight:700,color:C.urgent.text,cursor:"pointer",fontFamily:"inherit"}}>Report this message to the office</button>}
            </div>
          );
        })}
      </div>
      {note&&<div role="status" onClick={()=>setNote("")} style={{background:C.primaryLight,color:C.text,fontSize:12.5,lineHeight:1.45,padding:"9px 16px",flexShrink:0,cursor:"pointer"}}>{note}</div>}
      {conv?.closed
        ? <div style={{background:"#fff",borderTop:`1px solid ${C.border}`,padding:"16px",textAlign:"center",fontSize:13,color:C.faint,flexShrink:0}}>{conv.closed}</div>
        : (
        <div style={{background:"#fff",borderTop:`1px solid ${C.border}`,padding:"10px 12px",display:"flex",gap:8,alignItems:"flex-end",flexShrink:0}}>
          <textarea ref={box} rows={1} value={text} onChange={e=>setText(e.target.value)} onKeyDown={onKey} maxLength={2000} placeholder="Write a message" aria-label="Write a message"
            style={{flex:1,minWidth:0,resize:"none",border:`1px solid ${C.border}`,borderRadius:20,padding:"10px 15px",fontSize:16,lineHeight:1.4,fontFamily:"inherit",color:C.text,outline:"none",background:C.sunken,boxSizing:"border-box"}} />
          {/* Keep the keyboard up after sending: stop the tap moving focus. */}
          <button onPointerDown={e=>e.preventDefault()} onClick={send} disabled={!canSend} aria-label="Send"
            style={{width:44,height:44,borderRadius:"50%",border:"none",background:canSend?C.primary:C.border,color:canSend?"#fff":C.faint,display:"flex",alignItems:"center",justifyContent:"center",cursor:canSend?"pointer":"default",flexShrink:0}}><Icon name="send" size={19} /></button>
        </div>
      )}
    </div>
  );
}

function NewChat({box,onBack,onOpen,onChanged}) {
  const [people,setPeople]=useState(null);
  const [error,setError]=useState("");
  const [q,setQ]=useState("");
  const load=()=>msgFetch("/people").then(j=>setPeople(j.people)).catch(e=>setError(e.message));
  useEffect(()=>{load();},[]);
  const shown=(people||[]).filter(p=>matches(p,q));
  const flip=async()=>{ setError(""); try{ await msgFetch("/settings",{findable:box.findable!==true}); await onChanged(); await load(); }catch(e){ setError(e.message); } };
  const row=(key,face,name,sub,onClick)=>(
    <button key={key} onClick={onClick} style={rowBtn}>
      {face}
      <span style={{minWidth:0}}>
        <span style={{display:"block",fontSize:14,fontWeight:700,overflowWrap:"anywhere"}}>{name}</span>
        <span style={{display:"block",fontSize:12,color:C.faint,marginTop:1}}>{sub}</span>
      </span>
    </button>
  );
  return (
    <div style={{flex:1,minHeight:0,display:"flex",flexDirection:"column"}}>
      <MsgBar top back="Messages" onBack={onBack} title="New chat"><div style={{marginTop:10}}><SearchBox value={q} onChange={setQ} placeholder="Search by name" /></div></MsgBar>
      <div style={{flex:1,overflowY:"auto",padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:8}}>
        {error&&<ErrorNote>{error}</ErrorNote>}
        {!people&&!error&&<div style={{fontSize:12.5,color:C.faint,textAlign:"center",padding:"24px 0"}}>Loading…</div>}
        {people&&!box?.canAnnounce&&!q&&row("office",<ChatFace role="office" />,"The office","Anyone on staff can answer",()=>onOpen({to:"office"}))}
        {shown.map(p=>row(p.id,<ChatFace role={p.role} name={p.name} />,p.name,p.sub,()=>onOpen({to:p.id})))}
        {people&&!shown.length&&<div style={{fontSize:13,color:C.faint,textAlign:"center",padding:"20px"}}>{q?`Nobody on the app matches "${q}".`:(box?.canAnnounce||box?.canBeFindable?"Nobody else to message yet.":"Once the office links your account you'll be able to message staff by name too.")}</div>}
        {box?.canBeFindable&&(
          <div style={{marginTop:10,padding:"12px 14px",borderRadius:14,border:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:12,flexShrink:0}}>
            <span style={{flex:1,fontSize:12.5,color:C.muted,lineHeight:1.5}}>{box.findable?<>Other people who turned this on see you as <b>{box.myShortName}</b></>:"Other residents, owners and contractors can't find you, and you can't find them."}</span>
            <button onClick={flip} style={{...plainBtn,width:"auto",minHeight:44,padding:"0 16px",whiteSpace:"nowrap"}}>{box.findable?"Turn off":"Turn on"}</button>
          </div>
        )}
      </div>
    </div>
  );
}

// One message to many people. Two steps on purpose: it can't be taken back, so
// the last thing seen before sending is exactly who gets it.
const AUDIENCES = [
  ["everyone","Everyone",()=>true],
  ["resident","Residents",p=>p.role==="resident"&&p.linked],
  ["owner","Owners",p=>p.role==="owner"],
  ["vendor","Contractors",p=>p.role==="vendor"],
  ["employee","Office staff",p=>p.role==="employee"],
];
const peopleCount = (x) => `${x} ${x===1?"person":"people"}`;

function Announce({onBack}) {
  const [people,setPeople]=useState(null);
  const [aud,setAud]=useState("everyone");
  const [ids,setIds]=useState(()=>new Set());
  const [q,setQ]=useState("");
  const [body,setBody]=useState("");
  const [email,setEmail]=useState(true);
  const [plan,setPlan]=useState(null);        // what the server says sending would do
  const [result,setResult]=useState(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [sendId,setSendId]=useState("");
  useEffect(()=>{ msgFetch("/people").then(j=>setPeople(j.people)).catch(e=>setError(e.message)); },[]);

  const all=people||[];
  const count=aud==="custom"?ids.size:all.filter(AUDIENCES.find(a=>a[0]===aud)[2]).length;
  const input={audience:aud,userIds:aud==="custom"?[...ids]:undefined,body:body.trim(),email};
  const ready=Boolean(body.trim()&&count&&!busy);
  const ask=async(extra,then)=>{
    setBusy(true); setError("");
    try{ then(await msgFetch("/announce",{...input,...extra})); }catch(e){ setError(e.message); }
    setBusy(false);
  };
  // One id for this exact message, so pressing Send twice still sends it once.
  const review=()=>{ if(ready) ask({preview:true},(p)=>{ setSendId(newId()); setPlan(p); }); };
  const send=()=>{ if(!busy) ask({id:sendId},setResult); };

  const shell=(back,goBack,title,children)=>(
    <div style={{flex:1,minHeight:0,display:"flex",flexDirection:"column"}}>
      <MsgBar top back={back} onBack={goBack} title={title} />
      <div style={{flex:1,overflowY:"auto",padding:"16px",display:"flex",flexDirection:"column",gap:14}}>{children}</div>
    </div>
  );

  if(result) return shell("Messages",onBack,"Message sent",<>
    <div style={{background:C.done.bg,border:`1px solid ${C.done.border}`,borderRadius:16,padding:"16px"}}>
      <div style={{fontSize:15,fontWeight:700,color:C.done.text,marginBottom:6}}>Sent to {peopleCount(result.people)}</div>
      <div style={{fontSize:13,color:C.text,lineHeight:1.55}}>It&apos;s in the app for all of them. {result.notified} got a phone notification and {result.emailed} got an email.</div>
    </div>
    <div style={{fontSize:12.5,color:C.faint,lineHeight:1.5}}>Replies come back to the office as private chats. Nobody sees who else got it.</div>
    <button onClick={onBack} style={primaryBtn()}>Done</button>
  </>);

  if(plan) return shell("Edit",()=>{setPlan(null);setError("");},`Send to ${peopleCount(plan.people)}?`,<>
    {error&&<ErrorNote>{error}</ErrorNote>}
    <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"14px 16px",flexShrink:0}}>
      <Overline style={{marginBottom:6}}>To</Overline>
      <div style={{fontSize:14,fontWeight:600,color:C.text,marginBottom:14}}>{plan.label}</div>
      <Overline style={{marginBottom:6}}>Message</Overline>
      <div style={{fontSize:14.5,color:C.text,lineHeight:1.5,whiteSpace:"pre-wrap",overflowWrap:"anywhere"}}>{body.trim()}</div>
    </div>
    <div style={{fontSize:12.5,color:C.muted,lineHeight:1.6}}>
      {peopleCount(plan.notify)} will get a phone notification.{!email?" Nobody will be emailed.":!plan.canEmail?" Email isn't set up on this copy of the app.":` ${peopleCount(plan.email)} without notifications will get an email.`}
      {email&&plan.canEmail&&plan.noEmailLeft>0&&<b> Today&apos;s email limit leaves out {plan.noEmailLeft}; they&apos;ll see it when they open the app.</b>}
      {" "}It can&apos;t be unsent.
    </div>
    <button onClick={send} disabled={busy} style={primaryBtn(!busy)}>{busy?"Sending…":`Send to ${peopleCount(plan.people)}`}</button>
  </>);

  const pickable=all.filter(p=>matches(p,q));
  const allShown=pickable.length>0&&pickable.every(p=>ids.has(p.id));
  const toggle=(list,on)=>setIds(prev=>{ const s=new Set(prev); list.forEach(p=>on?s.add(p.id):s.delete(p.id)); return s; });
  return shell("Messages",onBack,"Mass message",<>
    {error&&<ErrorNote>{error}</ErrorNote>}
    <div>
      <Overline style={{marginBottom:8}}>Who gets it</Overline>
      <div style={{display:"flex",flexWrap:"wrap",gap:8}}>
        {[...AUDIENCES,["custom","Choose people"]].map(([id,label,f])=>(
          <button key={id} aria-pressed={aud===id} onClick={()=>setAud(id)} style={{minHeight:44,padding:"0 15px",borderRadius:22,border:`1.5px solid ${aud===id?C.primary:C.border}`,background:aud===id?C.primary:"#fff",color:aud===id?"#fff":C.text,fontSize:13,fontWeight:600,cursor:"pointer",fontFamily:"inherit"}}>
            {label}{f&&people?` (${all.filter(f).length})`:id==="custom"&&ids.size?` (${ids.size})`:""}
          </button>
        ))}
      </div>
    </div>
    {aud==="custom"&&(
      <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:12,flexShrink:0}}>
        <SearchBox value={q} onChange={setQ} placeholder="Search a name, unit or street" />
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"4px 4px"}}>
          <span style={{fontSize:12,color:C.faint}}>{ids.size} chosen</span>
          {pickable.length>0&&<button onClick={()=>toggle(pickable,!allShown)} style={{background:"none",border:"none",minHeight:44,fontSize:12.5,fontWeight:700,color:C.primary,cursor:"pointer",fontFamily:"inherit"}}>{allShown?"Clear":"Choose"} {q?`these ${pickable.length}`:"all"}</button>}
        </div>
        <div style={{maxHeight:250,overflowY:"auto"}}>
          {pickable.map(p=>(
            <label key={p.id} style={{display:"flex",alignItems:"center",gap:12,padding:"9px 4px",borderTop:`1px solid ${C.border}`,cursor:"pointer",minHeight:48}}>
              <input type="checkbox" checked={ids.has(p.id)} onChange={e=>toggle([p],e.target.checked)} style={{width:20,height:20,accentColor:C.primary,flexShrink:0}} />
              <span style={{minWidth:0}}>
                <span style={{display:"block",fontSize:13.5,fontWeight:600,color:C.text,overflowWrap:"anywhere"}}>{p.name}</span>
                <span style={{display:"block",fontSize:11.5,color:C.faint}}>{p.sub}</span>
              </span>
            </label>
          ))}
          {people&&!pickable.length&&<div style={{fontSize:12.5,color:C.faint,padding:"14px 4px"}}>Nobody on the app matches that.</div>}
        </div>
      </div>
    )}
    <div>
      <Overline style={{marginBottom:8}}>Message</Overline>
      <textarea value={body} onChange={e=>setBody(e.target.value)} maxLength={2000} rows={5} aria-label="Message" placeholder="For example: The water will be off Thursday from 9 to 11 am while a valve is replaced."
        style={{width:"100%",border:`1px solid ${C.border}`,borderRadius:14,padding:"13px 14px",fontSize:16,lineHeight:1.45,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",resize:"vertical",boxSizing:"border-box",display:"block"}} />
      {body.length>1700&&<div style={{fontSize:11.5,color:C.faint,textAlign:"right",marginTop:4}}>{2000-body.length} characters left</div>}
    </div>
    <label style={{display:"flex",gap:12,alignItems:"center",cursor:"pointer",minHeight:44}}>
      <input type="checkbox" checked={email} onChange={e=>setEmail(e.target.checked)} style={{width:20,height:20,accentColor:C.primary,flexShrink:0}} />
      <span style={{fontSize:13,color:C.text,lineHeight:1.45}}>Also email people who don&apos;t have notifications on</span>
    </label>
    <button onClick={review} disabled={!ready} style={primaryBtn(ready)}>{busy?"Checking…":!people?(error?"Couldn't load people":"Loading people…"):!count?"Choose who gets it":!body.trim()?"Write your message":"Review before sending"}</button>
  </>);
}

// ── REQUEST HISTORY ───────────────────────────────────────────────────────────
// What Buildium has recorded on each job. Loaded one at a time, because fetching
// every history up front would cost a request per work order.
function JobList({orders,seen,onOpen}) {
  const open=orders.filter(o=>o.status!=="done"), closed=orders.filter(o=>o.status==="done");
  const row=(o)=>(
    <button key={o.id} onClick={()=>onOpen(o)} style={{...rowBtn,alignItems:"flex-start"}}>
      <span style={{flex:1,minWidth:0}}>
        <span style={{display:"block",fontSize:13.5,fontWeight:700,lineHeight:1.3}}>{o.title}</span>
        <span style={{display:"block",fontSize:11.5,color:C.faint,marginTop:2}}>{[o.address,o.unit].filter(Boolean).join(" · ")}</span>
      </span>
      <span style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:5,flexShrink:0}}>
        <Badge status={o.status} />
        {!seen.includes(o.id)&&o.status!=="done"&&<span style={{fontSize:10.5,color:C.faint}}>Not opened</span>}
      </span>
    </button>
  );
  return (
    <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:10}}>
      {open.length>0&&<Overline>Open</Overline>}
      {open.map(row)}
      {closed.length>0&&<Overline style={{paddingTop:8}}>Closed</Overline>}
      {closed.slice(0,25).map(row)}
    </div>
  );
}

function JobHistory({order,role,onBack,onAsk}) {
  const [rows,setRows]=useState(null);
  const [error,setError]=useState("");
  useEffect(()=>{
    let alive=true;
    fetch(`/api/buildium/orders/${encodeURIComponent(order.id)}/messages`,{cache:"no-store"})
      .then(async r=>{ const j=await r.json().catch(()=>({})); if(!r.ok) throw new Error(j.error||"Couldn't load that history."); return j; })
      .then(j=>{ if(alive) setRows(j.messages||[]); })
      .catch(e=>{ if(alive){ setError(e.message); setRows([]); } });
    return ()=>{alive=false;};
  },[order.id]);
  return (
    <div style={{flex:1,minHeight:0,display:"flex",flexDirection:"column"}}>
      <MsgBar top back="Messages" onBack={onBack}>
        <div style={{fontSize:16,fontWeight:700,color:C.text,lineHeight:1.3}}>{order.title}</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:2}}>{[order.address,order.unit].filter(Boolean).join(" · ")}</div>
      </MsgBar>
      <div style={{flex:1,overflowY:"auto",padding:"14px 16px",display:"flex",flexDirection:"column",gap:10}}>
        {rows===null&&<div style={{fontSize:12.5,color:C.faint,textAlign:"center",padding:"20px 0"}}>Loading the history…</div>}
        {error&&<ErrorNote>{error}</ErrorNote>}
        {rows&&!rows.length&&!error&&<div style={{fontSize:12.5,color:C.faint,textAlign:"center",padding:"20px 0"}}>Nothing has been written on this job yet.</div>}
        {(rows||[]).map(m=>(
          <div key={m.id} style={{alignSelf:m.fromOffice?"flex-start":"flex-end",maxWidth:"86%"}}>
            <div style={{fontSize:10.5,color:C.faint,marginBottom:3,textAlign:m.fromOffice?"left":"right"}}>{m.author}{m.at?` · ${fmtDate(officeDate(m.at))}`:""}</div>
            <div style={{background:m.system?C.sunken:(m.fromOffice?"#fff":C.primary),color:m.system?C.muted:(m.fromOffice?C.text:"#fff"),border:m.fromOffice?`1px solid ${C.border}`:"none",borderRadius:14,padding:"10px 13px",fontSize:13,lineHeight:1.5,whiteSpace:"pre-wrap",overflowWrap:"anywhere",fontStyle:m.system?"italic":"normal"}}>{m.body}</div>
          </div>
        ))}
        {role!=="employee"&&<button onClick={onAsk} style={{...plainBtn,marginTop:6,flexShrink:0}}>Message the office about this</button>}
      </div>
    </div>
  );
}


// Tap your picture to change it.
//
// Two inputs, not one. A single input with no `capture` attribute does make iOS
// and Android offer their own Take Photo / Photo Library sheet — but that sheet
// is the operating system's, it is worded differently on every device, and in a
// home-screen web app it is not guaranteed to appear at all. Naming both actions
// in the app means the camera is never a thing you have to know is hidden behind
// a picker.
//
// The camera input uses capture="user" — the front camera, which is the one a
// person takes their own picture with. Desktop ignores `capture` and opens a file
// picker either way.
function AvatarEditor({initial, color}) {
  const {userId, avatarVersion, bumpAvatar} = useMe();
  const libraryRef = useRef(null);
  const cameraRef = useRef(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [preview,setPreview] = useState(null); // shown instantly while it uploads
  const [hasPic,setHasPic] = useState(false);

  // Whether there is a picture to offer removing. A 404 is the normal answer.
  useEffect(()=>{
    let alive=true;
    if(!userId) return;
    fetch(`/api/profile/avatar?userId=${encodeURIComponent(userId)}&v=${avatarVersion}`)
      .then(r=>{ if(alive) setHasPic(r.ok); }).catch(()=>{});
    return ()=>{alive=false;};
  },[userId,avatarVersion]);

  useEffect(()=>()=>{ if(preview) URL.revokeObjectURL(preview); },[preview]);

  const onFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // so picking the same file twice still fires
    if(!file) return;
    setError(""); setPreview(URL.createObjectURL(file)); setBusy(true);
    try{
      const body = new FormData(); body.append("file", await shrink(file));
      const res = await fetch("/api/profile/avatar",{method:"POST",body});
      const json = await res.json().catch(()=>({}));
      // The host turns away anything over 4.5MB itself, with no message of ours.
      if(!res.ok) throw new Error(json.error||(res.status===413?"That photo is too large. Please choose a smaller one.":"Upload failed."));
      bumpAvatar?.(); setHasPic(true); setPreview(null);
    }catch(err){ setError(err.message||"Upload failed."); setPreview(null); }
    setBusy(false);
  };

  const remove = async () => {
    setBusy(true); setError("");
    try{
      await fetch("/api/profile/avatar",{method:"DELETE"});
      bumpAvatar?.(); setHasPic(false);
    }catch(err){ setError("Couldn't remove that."); }
    setBusy(false);
  };

  const pick = (ref) => { if(!busy) ref.current?.click(); };
  const btn = (primary) => ({
    display:"inline-flex",alignItems:"center",gap:6,
    fontSize:11.5,fontWeight:700,fontFamily:"inherit",
    padding:"8px 13px",borderRadius:20,minHeight:34,
    border:primary?"none":`1px solid ${C.border}`,
    background:primary?C.primary:"#fff",
    color:primary?"#fff":C.primary,
    cursor:busy?"default":"pointer",opacity:busy?.6:1,
  });

  return (
    <div style={{display:"flex",flexDirection:"column",alignItems:"center"}}>
      <input ref={libraryRef} type="file" accept="image/*" onChange={onFile} style={{display:"none"}} />
      <input ref={cameraRef} type="file" accept="image/*" capture="user" onChange={onFile} style={{display:"none"}} />

      <div onClick={()=>pick(libraryRef)} style={{position:"relative",cursor:busy?"default":"pointer",marginBottom:11}}>
        {preview
          ? <img src={preview} alt="" style={{width:72,height:72,borderRadius:"50%",objectFit:"cover",opacity:.55,boxShadow:`0 4px 16px ${color}44`}} />
          : <Avatar size={72} fontSize={26} initial={initial} color={color} ring={`0 4px 16px ${color}44`} />}
        {/* The camera chip is the affordance — a bare circle doesn't read as tappable. */}
        <div style={{position:"absolute",right:-2,bottom:-2,width:26,height:26,borderRadius:"50%",background:C.primary,border:"2px solid #fff",display:"flex",alignItems:"center",justifyContent:"center",boxShadow:"0 2px 6px rgba(13,27,51,.28)"}}>
          <Icon name="camera" size={13} style={{color:"#fff"}} />
        </div>
      </div>

      {busy ? (
        <div style={{fontSize:11.5,fontWeight:700,color:C.muted,marginBottom:8,minHeight:34,display:"flex",alignItems:"center"}}>Saving…</div>
      ) : (
        <div style={{display:"flex",gap:8,marginBottom:8,flexWrap:"wrap",justifyContent:"center"}}>
          <button onClick={()=>pick(cameraRef)} style={btn(true)}>
            <Icon name="camera" size={13} style={{color:"#fff"}} />Take a photo
          </button>
          <button onClick={()=>pick(libraryRef)} style={btn(false)}>
            {hasPic?"Choose another":"Choose a photo"}
          </button>
          {hasPic&&(
            <button onClick={remove} style={{...btn(false),color:C.muted,border:"none",background:"transparent"}}>Remove</button>
          )}
        </div>
      )}

      {error&&<div style={{fontSize:11,fontWeight:600,color:C.urgent.text,marginBottom:6,textAlign:"center",maxWidth:260,lineHeight:1.45}}>{error}</div>}
    </div>
  );
}

// What the owner is actually owed.
//
// Assembled from Buildium's own cash accounts rather than named after Buildium's
// "available balance" column, because that column's exact definition hasn't been
// confirmed against this account — so the block says what each number IS and
// where it comes from, and leaves the office as the authority. A money figure a
// person can't reconcile is worse than no figure.
function OwnerBalanceBlock({balance}) {
  const [open,setOpen]=useState(false);
  if(!balance) {
    return (
      <div style={{margin:"12px 16px 0",padding:"14px 16px",background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,boxShadow:C.shadowSm}}>
        <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Your balance</div>
        <div style={{fontSize:12.5,color:C.muted,lineHeight:1.55}}>
          We couldn&apos;t load your balance just now. For an up-to-date figure, <CallOffice />.
        </div>
      </div>
    );
  }
  const {held=0,reserve=0,available=0,asOf,properties=0,accounts=[],reserveCountedOn=0}=balance;
  const negative = available < 0;
  return (
    <div style={{margin:"12px 16px 0",background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,overflow:"hidden",boxShadow:C.shadowSm,flexShrink:0}}>
      <div style={{padding:"16px 16px 14px",background:negative?C.pending.bg:C.goldSoft,borderBottom:`1px solid ${C.border}`}}>
        <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:negative?C.pending.text:C.goldDeep,marginBottom:6}}>
          Available to draw
        </div>
        <div style={{fontSize:30,fontWeight:600,fontFamily:C.display,color:negative?C.pending.text:C.text,lineHeight:1.05,letterSpacing:"-.01em"}}>
          {money(available)}
        </div>
        <div style={{fontSize:11.5,color:negative?C.pending.text:C.muted,marginTop:6,lineHeight:1.5}}>
          {negative
            ? "This account is below the reserve the office holds back, so there is nothing to draw at the moment."
            : `Across ${properties===1?"your property":`your ${properties} properties`}, as of ${fmtDate(asOf)}.`}
        </div>
      </div>

      <div style={{padding:"12px 16px"}}>
        <BalanceRow label="Held on your behalf" value={money(held)} />
        {/* Named, not hidden: 122 of the 306 properties carry a reserve, and an
            owner who sees only the net figure has no way to explain the gap. */}
        <BalanceRow label={`Less reserve${reserveCountedOn?` · ${reserveCountedOn===1?"1 property":`${reserveCountedOn} properties`}`:""}`} value={reserve?`− ${money(reserve)}`:money(0)} muted />
        <div style={{height:1,background:C.border,margin:"10px 0"}} />
        <BalanceRow label="Available" value={money(available)} bold />

        {accounts.length>0&&(
          <>
            <div onClick={()=>setOpen(o=>!o)} style={{marginTop:10,fontSize:11.5,fontWeight:700,color:C.primary,cursor:"pointer",display:"flex",alignItems:"center",gap:5}}>
              {open?"Hide":"Where this comes from"}<span style={{fontSize:9,opacity:.7}}>{open?"▲":"▼"}</span>
            </div>
            {open&&(
              <div style={{marginTop:8,padding:"10px 12px",background:C.sunken,borderRadius:10,border:`1px solid ${C.border}`}}>
                {accounts.map((a,i)=>(
                  <BalanceRow key={i} label={a.name} value={money(a.balance)} small />
                ))}
                <div style={{fontSize:10.5,color:C.faint,lineHeight:1.5,marginTop:8}}>
                  Cash actually in hand, not rent that has been billed. The office&apos;s
                  own statement is the final word — if this looks wrong, <CallOffice />.
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
const BalanceRow = ({label,value,bold,muted,small}) => (
  <div style={{display:"flex",justifyContent:"space-between",alignItems:"baseline",gap:12,padding:small?"3px 0":"4px 0"}}>
    <span style={{fontSize:small?11.5:12.5,color:muted?C.faint:C.muted,minWidth:0,overflowWrap:"anywhere"}}>{label}</span>
    <span style={{fontSize:small?11.5:13,fontWeight:bold?700:600,color:bold?C.text:muted?C.faint:C.text,whiteSpace:"nowrap",fontVariantNumeric:"tabular-nums"}}>{value}</span>
  </div>
);

// Turning notifications on.
//
// The hard case is iPhone: web push exists only from iOS 16.4 and only inside an
// app added to the Home Screen. In a Safari tab the button would appear to work
// and then never deliver anything, so an uninstalled iPhone is told to install
// first instead of being shown a toggle that lies.
function NotificationSetting() {
  const [state,setState]=useState(null);   // null while we work out what this device can do
  const [devices,setDevices]=useState(0);
  const [offHere,setOffHere]=useState("");   // turned off on this device, though others may be on
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");

  useEffect(()=>{
    let alive=true;
    (async()=>{
      const mod=await import("@/lib/pushClient");
      const off=await mod.offOnThisDevice();
      if(!alive) return;
      setState(mod.pushState()); setOffHere(off);
      try{
        const r=await fetch("/api/push/subscribe");
        const j=await r.json().catch(()=>({}));
        if(alive&&r.ok) setDevices(j.devices||0);
      }catch{}
    })();
    return ()=>{alive=false;};
  },[]);

  const on = devices>0 && !offHere && (state==="on"||state==="native");
  const toggle=async()=>{
    if(busy) return;
    setBusy(true); setError("");
    const mod=await import("@/lib/pushClient");
    const res = on ? await mod.disablePush() : await mod.enablePush();
    if(res?.error) setError(res.error);
    else setDevices(on ? 0 : (res.devices||1));
    const off=await mod.offOnThisDevice();
    setState(mod.pushState()); setOffHere(off);
    setBusy(false);
  };

  if(state===null||state==="hidden") return null;

  const blocked = state==="blocked";
  const needsInstall = state==="needs-install";
  const unsupported = state==="unsupported";

  return (
    <div style={{margin:"12px 16px 0",padding:"14px 16px",background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,boxShadow:C.shadowSm}}>
      <div style={{display:"flex",alignItems:"center",gap:12}}>
        <div style={{width:36,height:36,borderRadius:10,background:on?C.done.bg:C.primaryLight,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
          <Icon name="bell" size={18} style={{color:on?C.done.text:C.primary}} />
        </div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:13,fontWeight:700,color:C.text}}>Notifications</div>
          <div style={{fontSize:11.5,color:C.faint,lineHeight:1.45,marginTop:1}}>
            {/* In the App Store build the device token is stored but nothing
                delivers to it yet: lib/push.js sends over web-push only and
                counts native devices as nativePending. Say what actually
                happened, which is that permission was granted. */}
            {on ? (state==="native" ? "Allowed on this device"
                                    : devices>1?`On for ${devices} devices`:"On for this device")
               : state==="native" ? "Off"
               : needsInstall ? "Add the app to your home screen first"
               : blocked ? "Blocked in your phone's settings"
               : unsupported ? "Not available on this device"
               : "Off"}
          </div>
        </div>
        {(state==="native"||(!needsInstall&&!unsupported&&!blocked))&&(
          <button onClick={toggle} disabled={busy}
            style={{background:on?"#fff":C.primary,color:on?C.muted:"#fff",border:on?`1px solid ${C.border}`:"none",
                    fontSize:12,fontWeight:700,padding:"8px 14px",borderRadius:20,cursor:busy?"default":"pointer",
                    fontFamily:"inherit",minHeight:34,whiteSpace:"nowrap",opacity:busy?.6:1}}>
            {busy?"…":on?"Turn off":"Turn on"}
          </button>
        )}
      </div>
      {needsInstall&&(
        <div style={{fontSize:11.5,color:C.muted,lineHeight:1.55,marginTop:10,paddingTop:10,borderTop:`1px solid ${C.border}`}}>
          Tap the share button in Safari, then <b>Add to Home Screen</b>. Open the app
          from there and this will switch on.
        </div>
      )}
      {error&&<div style={{fontSize:11.5,color:C.urgent.text,lineHeight:1.5,marginTop:9}}>{error}</div>}
    </div>
  );
}

function ProfileScreen({me,role,setRole,onNav,onSignOut,onAccountDeleted,canViewAs,ownerBalance}) {
  const p=ROLES[role];
  const displayName = me?.entity?.name || p.name;
  const displaySub = me?.entity?.sub || (me?.entity?.unit ? `${me.entity.unit}${me.entity.address&&me.entity.address!=="—"?` · ${me.entity.address}`:""}` : p.sub);
  const initial = (displayName||"?").trim()[0]?.toUpperCase() || p.init;
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={()=>onNav("home")} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer"}}>← Home</span>
      </div>
      {/* flexShrink 0: this screen is a scrolling flex column, and once its
          contents outgrow the screen the browser shrinks children to fit.
          With overflow hidden this card could shrink to nothing at all. */}
      <div style={{margin:"16px 16px 0",background:"#fff",borderRadius:20,border:`1px solid ${C.border}`,overflow:"hidden",flexShrink:0,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 4px 16px rgba(16,24,40,0.06)"}}>
        <div style={{background:`linear-gradient(135deg,${p.color}22 0%,${p.color}08 100%)`,padding:"24px 20px",display:"flex",flexDirection:"column",alignItems:"center",borderBottom:`1px solid ${C.border}`}}>
          <AvatarEditor initial={initial} color={p.color} />
          <div style={{fontSize:19,fontWeight:700,color:C.text,marginBottom:4}}>{displayName}</div>
          <div style={{fontSize:12.5,color:C.muted,marginBottom:4}}>{displaySub}</div>
          {me?.email&&<div style={{fontSize:11.5,color:C.faint,marginBottom:10}}>{me.email}</div>}
          <span style={{fontSize:11,fontWeight:700,padding:"4px 12px",borderRadius:20,background:p.labelBg,color:p.labelText}}>{p.label}</span>
        </div>
        <div style={{padding:"14px 20px"}}>
          <div style={{fontSize:12.5,color:C.muted,lineHeight:1.55}}>
            {role==="employee"&&"Full work order management, vendor assignment, and team oversight."}
            {role==="resident"&&"Submit maintenance requests, track your open issues, and manage your lease."}
            {role==="owner"&&"Portfolio visibility, work order status, and property health at a glance."}
            {role==="vendor"&&"Your assigned jobs, scheduling, and completion submissions."}
            {role==="applicant"&&"Track your application status and next steps."}
          </div>
        </div>
      </div>
      {/* An owner's money, directly under their name. This screen was previously
          the one place with nothing on it worth opening — the Owner report
          button led here and found a role description. */}
      {/* Always here, whatever the balance. Home only offers to pay when
          something is owed, which left a resident paying early or setting up
          payments with no way into the Resident Center from the app. */}
      {role==="resident" && (
        <a href={PAY_URL} target="_blank" rel="noopener noreferrer"
           style={{margin:"12px 16px 0",padding:"14px 16px",background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,boxShadow:C.shadowSm,display:"flex",alignItems:"center",gap:12,textDecoration:"none",cursor:"pointer",flexShrink:0}}>
          <div style={{width:36,height:36,borderRadius:10,background:C.primaryLight,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
            <Icon name="card" size={18} style={{color:C.primary}} />
          </div>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:13,fontWeight:700,color:C.text}}>Pay rent</div>
            <div style={{fontSize:11.5,color:C.faint,lineHeight:1.45,marginTop:1}}>Goes straight to the payment page</div>
          </div>
          <Icon name="caretRight" size={16} style={{color:C.faint}} />
        </a>
      )}
      <NotificationSetting />
      {role==="owner" && <OwnerBalanceBlock balance={ownerBalance} />}
      {canViewAs && (
        <div style={{margin:"12px 16px 0"}}>
          <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:8,paddingLeft:2}}>Demo · view as another role</div>
          <div style={{display:"flex",flexDirection:"column",gap:8}}>
            {Object.values(ROLES).map(r=>{
              const active=r.key===role;
              return (
                <div key={r.key} onClick={()=>{setRole(r.key);onNav("home");}} style={{background:"#fff",borderRadius:16,border:active?`2px solid ${C.primary}`:`1px solid ${C.border}`,padding:"14px 16px",cursor:"pointer",display:"flex",alignItems:"center",gap:14,boxShadow:active?"0 0 0 4px rgba(13,27,51,0.10)":"0 1px 2px rgba(16,24,40,0.04)"}}>
                  <div style={{width:44,height:44,borderRadius:"50%",background:active?C.primary:r.color+"22",display:"flex",alignItems:"center",justifyContent:"center",fontSize:17,fontWeight:700,color:active?"#fff":r.color,flexShrink:0}}>{r.init}</div>
                  <div style={{flex:1}}>
                    <div style={{fontSize:14,fontWeight:700,color:C.text}}>{r.name}</div>
                    <div style={{fontSize:11.5,color:C.muted,marginTop:1}}>{r.sub}</div>
                  </div>
                  <div style={{display:"flex",flexDirection:"column",alignItems:"flex-end",gap:4}}>
                    <span style={{fontSize:10,fontWeight:700,padding:"3px 9px",borderRadius:20,background:r.labelBg,color:r.labelText}}>{r.label}</span>
                    {active&&<span style={{fontSize:10,fontWeight:600,color:C.primary}}>Active ✓</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <div style={{margin:"12px 16px 0",padding:"14px 16px",background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,display:"flex",alignItems:"center",gap:12,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{width:36,height:36,borderRadius:10,background:C.primaryLight,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><Icon name="building" size={18} style={{color:C.primary}} /></div>
        <div><div style={{fontSize:13,fontWeight:700,color:C.text}}>Stephen Fleming Realty</div><div style={{fontSize:11.5,color:C.faint}}>Mechanicsburg, PA</div></div>
      </div>
      <div style={{margin:"12px 16px 0"}}>
        <button onClick={onSignOut} style={{width:"100%",background:"#fff",color:C.urgent.text,fontSize:13.5,fontWeight:700,padding:"13px",borderRadius:14,border:`1px solid ${C.urgent.border}`,cursor:"pointer",fontFamily:"inherit"}}>Sign out</button>
      </div>
      <DeleteAccount onDone={onAccountDeleted} />
    </div>
  );
}

// Closing your account for good.
//
// Apple requires this to be doable inside the app rather than by emailing
// someone (App Review 5.1.1(v)), and it has to be findable — but it is also the
// one irreversible button on the screen, so it opens an explanation first.
//
// The explanation matters more than the confirmation does. Deleting a sign-in
// and ending a tenancy are completely different things, and a resident who
// believed this cancelled their lease — or worse, believed it and was wrong —
// would have been failed by the app.
function DeleteAccount({onDone}) {
  const [open,setOpen]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");

  const go = async () => {
    if(busy) return;
    setBusy(true); setError("");
    const {deleteAccount} = await import("@/lib/auth/client");
    const res = await deleteAccount();
    setBusy(false);
    if(res?.error){ setError(res.error); return; }
    onDone?.();
  };

  if(!open){
    return (
      <div style={{margin:"14px 16px 24px",display:"flex",gap:16,justifyContent:"center",alignItems:"center"}}>
        {/* Apple wants the policy reachable from inside the app, not only from
            the store listing. */}
        <a href="/privacy" target="_blank" rel="noopener noreferrer" style={{fontSize:12,color:C.faint,textDecoration:"underline",textUnderlineOffset:3}}>
          Privacy policy
        </a>
        <span style={{color:C.border}}>·</span>
        <span onClick={()=>setOpen(true)} style={{fontSize:12,color:C.faint,cursor:"pointer",textDecoration:"underline",textUnderlineOffset:3}}>
          Delete my account
        </span>
      </div>
    );
  }

  return (
    <div style={{margin:"14px 16px 24px",padding:"16px",background:"#fff",borderRadius:16,border:`1px solid ${C.urgent.border}`,boxShadow:C.shadowSm}}>
      <div style={{fontSize:14,fontWeight:700,color:C.urgent.text,marginBottom:8}}>Delete your account?</div>
      <div style={{fontSize:12.5,color:C.body,lineHeight:1.6,marginBottom:10}}>
        This removes your sign-in for this app, along with your profile picture. You can sign up again at any time with the same email.
      </div>
      <div style={{padding:"11px 13px",borderRadius:12,background:C.sunken,border:`1px solid ${C.border}`,marginBottom:12}}>
        <div style={{fontSize:11.5,color:C.text,fontWeight:700,marginBottom:4}}>What this does not do</div>
        <div style={{fontSize:11.5,color:C.muted,lineHeight:1.55}}>
          It does not end your tenancy, cancel any maintenance request, or remove you
          from Stephen Fleming Realty&apos;s records. Those live with the office, not in
          this app. To change anything there, <CallOffice />.
        </div>
      </div>
      {error&&(
        <div style={{display:"flex",gap:8,alignItems:"flex-start",padding:"10px 12px",borderRadius:10,background:"#FEF2F2",border:"1px solid #FECACA",marginBottom:10}}>
          <Icon name="warning" size={15} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
          <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>{error}</span>
        </div>
      )}
      <div style={{display:"flex",gap:8}}>
        <button onClick={()=>{setOpen(false);setError("");}} disabled={busy}
          style={{flex:1,background:"#fff",color:C.primary,fontSize:13,fontWeight:700,padding:"12px",borderRadius:12,border:`1px solid ${C.border}`,cursor:busy?"default":"pointer",fontFamily:"inherit"}}>
          Keep my account
        </button>
        <button onClick={go} disabled={busy}
          style={{flex:1,background:busy?"#E5E1D8":C.urgent.text,color:busy?C.faint:"#fff",fontSize:13,fontWeight:700,padding:"12px",borderRadius:12,border:"none",cursor:busy?"default":"pointer",fontFamily:"inherit"}}>
          {busy?"Deleting…":"Delete for good"}
        </button>
      </div>
    </div>
  );
}

// ── INSPECTION RECORDS ───────────────────────────────────────────────────────
// Employees manage inspections here; owners get the same list read-only. Opening
// one loads the full checklist with notes and photo evidence.
// Emails a finished report to the office group address.
//
// This used to send `includeOwner: true`, which is why removing owners from
// reports on 2026-10-13 did nothing: the server default was switched off, but
// this call overrode it on every send, and the broker watched an owner receive
// a report the day after he was told they had stopped. Whether owners are
// included is a decision for INSPECTION_REPORT_OWNERS on the server, so this
// sends no opinion at all.
//
// It still reports honestly who the mail actually reached — an employee
// believing a report went somewhere it did not is the failure worth preventing.
function EmailReportButton({reportId, property}) {
  const [state,setState]=useState(null); // null | "sending" | {ok,sentTo,ownerNotes} | {error}
  const send=async()=>{
    setState("sending");
    try{
      const r=await fetch(`/api/inspections/${encodeURIComponent(reportId)}/email`,{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({}),
      });
      const j=await r.json().catch(()=>({}));
      setState(r.ok?{ok:true,sentTo:j.sentTo||[],ownerNotes:j.ownerNotes||[]}:{error:j.error||`Couldn't send (${r.status})`,ownerNotes:j.ownerNotes||[]});
    }catch(e){ setState({error:e.message}); }
  };
  if(state&&state!=="sending"&&state.ok){
    return (
      <div style={{padding:"12px 14px",borderRadius:12,background:C.done.bg,border:`1px solid ${C.done.border}`}}>
        <div style={{fontSize:13,fontWeight:700,color:C.done.text}}>Report sent</div>
        <div style={{fontSize:11.5,color:C.done.text,opacity:.9,marginTop:3,lineHeight:1.5,overflowWrap:"anywhere"}}>
          {state.sentTo.length?state.sentTo.join(", "):"No recipients"}
        </div>
        {state.ownerNotes.map((n,i)=>(
          <div key={i} style={{fontSize:11,color:C.pending.text,marginTop:5,lineHeight:1.45}}>{n}</div>
        ))}
      </div>
    );
  }
  return (
    <div>
      <button onClick={send} disabled={state==="sending"}
        style={{width:"100%",background:state==="sending"?"#E5E1D8":C.primary,color:state==="sending"?C.faint:"#fff",fontSize:13.5,fontWeight:700,padding:"12px",borderRadius:12,border:"none",cursor:state==="sending"?"default":"pointer",fontFamily:"inherit"}}>
        {state==="sending"?"Sending…":`Email this report${property?` for ${property}`:""}`}
      </button>
      {state&&state!=="sending"&&state.error&&(
        <div style={{marginTop:8,display:"flex",gap:8,alignItems:"flex-start",padding:"10px 12px",borderRadius:10,background:"#FEF2F2",border:"1px solid #FECACA"}}>
          <Icon name="warning" size={15} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
          <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>{state.error}</span>
        </div>
      )}
    </div>
  );
}

function InspectionsScreen({onBack,onNewInspection,role,setRole}) {
  const [list,setList]=useState(null);
  const [error,setError]=useState("");
  const [open,setOpen]=useState(null);      // selected inspection id
  const [detail,setDetail]=useState(null);
  const canManage = role==="employee";

  useEffect(()=>{
    let alive=true;
    fetch("/api/inspections").then(r=>r.json()).then(j=>{
      if(!alive) return;
      if(j.error) setError(j.error); else setList(j.inspections||[]);
    }).catch(()=>alive&&setError("Couldn't load inspections."));
    return ()=>{alive=false;};
  },[]);

  useEffect(()=>{
    let alive=true;
    if(!open){setDetail(null);return;}
    setDetail("loading");
    fetch(`/api/inspections/${open}`).then(r=>r.json()).then(j=>{
      if(alive) setDetail(j.inspection||null);
    }).catch(()=>alive&&setDetail(null));
    return ()=>{alive=false;};
  },[open]);

  // ── Detail view ──
  if(open){
    const d = detail==="loading"?null:detail;
    const failed=(d?.items||[]).filter(i=>i.result==="fail");
    const passed=(d?.items||[]).filter(i=>i.result==="pass");
    return (
      <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
        <AppHeader role={role} setRole={setRole} />
        <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
          <span className="fl-tap" onClick={()=>setOpen(null)} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← Inspections</span>
          <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>{d?.property||"Inspection"}</div>
          <div style={{fontSize:12.5,color:C.muted,marginTop:2}}>{[d?.scope,d?.date&&fmtDate(d.date),d?.by].filter(Boolean).join(" · ")}</div>
        </div>

        {detail==="loading"&&<div style={{padding:"28px",textAlign:"center",fontSize:12.5,color:C.muted}}>Loading report…</div>}
        {detail!=="loading"&&!d&&<div style={{padding:"28px",textAlign:"center",fontSize:12.5,color:C.muted}}>That report couldn't be loaded.</div>}

        {d&&(
          <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:12}}>
            {/* Send the finished report out. Recipients are the office group
                address and, looked up from Buildium, the owner of the property —
                so nobody has to remember who owns what. */}
            {canManage&&<EmailReportButton reportId={open} property={d.property} />}
            <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:8}}>
              <div style={{padding:"12px",borderRadius:12,background:C.done.bg,border:`1px solid ${C.done.border}`,textAlign:"center"}}>
                <div style={{fontSize:24,fontWeight:600,color:C.done.text,fontFamily:C.display,lineHeight:1}}>{d.passed}</div>
                <div style={{fontSize:10.5,fontWeight:600,color:C.done.text,marginTop:3}}>Passed</div>
              </div>
              <div style={{padding:"12px",borderRadius:12,background:d.failed>0?C.urgent.bg:C.sunken,border:`1px solid ${d.failed>0?C.urgent.border:C.border}`,textAlign:"center"}}>
                <div style={{fontSize:24,fontWeight:600,color:d.failed>0?C.urgent.text:C.muted,fontFamily:C.display,lineHeight:1}}>{d.failed}</div>
                <div style={{fontSize:10.5,fontWeight:600,color:d.failed>0?C.urgent.text:C.muted,marginTop:3}}>Flagged</div>
              </div>
            </div>
            {d.nextDate&&(
              <div style={{padding:"11px 13px",borderRadius:12,background:C.scheduled.bg,border:`1px solid ${C.scheduled.border}`,display:"flex",alignItems:"center",gap:9}}>
                <Icon name="calendar" size={16} style={{color:C.scheduled.text}} />
                <span style={{fontSize:12,color:C.scheduled.text,fontWeight:600}}>Next inspection {fmtDate(d.nextDate)}</span>
              </div>
            )}

            {failed.length>0&&(
              <div>
                <div className="fl-eyebrow" style={{marginBottom:8}}>Items needing attention</div>
                <div style={{display:"flex",flexDirection:"column",gap:10}}>
                  {failed.map((it,i)=>(
                    <div key={i} className="fl-rise" style={{background:"#fff",borderRadius:14,border:`1px solid ${C.urgent.border}`,padding:"13px 14px",boxShadow:C.shadowSm}}>
                      <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8,marginBottom:6}}>
                        <div style={{fontSize:13,fontWeight:600,color:C.text,lineHeight:1.35}}>{it.label}</div>
                        {it.critical&&<span style={{fontSize:9,fontWeight:700,letterSpacing:".06em",textTransform:"uppercase",color:C.urgent.text,whiteSpace:"nowrap"}}>Critical</span>}
                      </div>
                      {it.note&&<div style={{fontSize:12,color:C.body,lineHeight:1.5,marginBottom:it.photoPath?10:0}}>{it.note}</div>}
                      {it.photoPath&&<StoredPhoto path={it.photoPath} height={200} />}
                      {!it.photoPath&&<div style={{fontSize:11,color:C.faint,fontStyle:"italic"}}>No photo attached</div>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {passed.length>0&&(
              <div>
                <div className="fl-eyebrow" style={{marginBottom:8}}>Passed ({passed.length})</div>
                <div style={{background:"#fff",borderRadius:14,border:`1px solid ${C.border}`,overflow:"hidden"}}>
                  {passed.map((it,i)=>(
                    <div key={i} style={{display:"flex",alignItems:"center",gap:9,padding:"9px 13px",borderBottom:i<passed.length-1?`1px solid ${C.border}`:"none"}}>
                      <Icon name="check" size={14} style={{color:C.done.text}} />
                      <span style={{fontSize:12.5,color:C.body}}>{it.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {(d.items||[]).length===0&&(
              <div style={{textAlign:"center",padding:"24px 16px",fontSize:12.5,color:C.muted,lineHeight:1.5}}>
                This report was recorded before item-level detail was captured, so only the totals are available.
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // ── List view ──
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 12px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
          <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer"}}>← Home</span>
          <span style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Inspections</span>
          {canManage
            ? <button onClick={onNewInspection} style={{background:C.primary,color:"#fff",fontSize:12,fontWeight:700,padding:"7px 13px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit"}}>+ New</button>
            : <span style={{fontSize:12,color:C.faint}}>View only</span>}
        </div>
        <div style={{fontSize:11.5,color:C.muted}}>Completed reports with photo evidence</div>
      </div>

      <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:10}}>
        {error&&<div style={{fontSize:12.5,color:C.urgent.text,padding:"12px",background:C.urgent.bg,borderRadius:12,border:`1px solid ${C.urgent.border}`}}>{error}</div>}
        {list===null&&!error&&<div style={{textAlign:"center",padding:"28px",fontSize:12.5,color:C.muted}}>Loading…</div>}

        {list&&list.length===0&&(
          <div style={{textAlign:"center",padding:"40px 24px"}}>
            <div style={{display:"flex",justifyContent:"center",marginBottom:12,color:C.faint}}><Icon name="clipboard" size={30} strokeWidth={1.6} /></div>
            <div style={{fontSize:14.5,fontWeight:700,color:C.text,marginBottom:6}}>No inspections yet</div>
            <div style={{fontSize:12.5,color:C.muted,lineHeight:1.55}}>
              {canManage?"Start one and it'll be saved here with its photos.":"Completed inspections will appear here."}
            </div>
          </div>
        )}

        {(list||[]).map(ins=>(
          <div key={ins.id} className="fl-rise fl-card" onClick={()=>setOpen(ins.id)} style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",cursor:"pointer",boxShadow:C.shadow}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:8,marginBottom:8}}>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:14,fontWeight:600,color:C.text}}>{ins.property}</div>
                <div style={{fontSize:11.5,color:C.muted,marginTop:2}}>{[ins.scope,ins.by].filter(Boolean).join(" · ")}</div>
              </div>
              <Icon name="caretRight" size={16} style={{color:C.faint,marginTop:2}} />
            </div>
            <div style={{display:"flex",gap:6,alignItems:"center",flexWrap:"wrap"}}>
              <span style={{fontSize:10.5,fontWeight:700,padding:"3px 9px",borderRadius:20,background:C.done.bg,color:C.done.text,border:`1px solid ${C.done.border}`}}>{ins.passed} passed</span>
              {ins.failed>0&&<span style={{fontSize:10.5,fontWeight:700,padding:"3px 9px",borderRadius:20,background:C.urgent.bg,color:C.urgent.text,border:`1px solid ${C.urgent.border}`}}>{ins.failed} flagged</span>}
              <span style={{fontSize:11,color:C.faint,marginLeft:"auto"}}>{fmtDate(ins.date)}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── INSPECTION SCREEN ────────────────────────────────────────────────────────
// The seeded checklists and completed-inspection records that stood here are
// gone. Checklists now come from the database via /api/buildium/templates, and
// completed reports from the inspections table — both real, both durable.

function InspectionScreen({draft,onBack,backLabel,templates=[],templatesUnread,properties=[],onManageTemplates,onInspectionDone,onDone,role,setRole}) {
  // Every completed report used to be filed against a hardcoded "330 Pine Ave"
  // — an address that does not exist in this portfolio. A real inspection has
  // to name the real property it was carried out at, so it is chosen here and
  // required before the report can be submitted.
  //
  // `draft` is this form as it was last left. It outlives the screen, so going to
  // the templates or another tab and back doesn't lose the answers.
  const kept = draft.current;
  const [property, setProperty] = useState(kept.property||"");
  const [templateId, setTemplateId] = useState(templates.some(t=>t.id===kept.templateId)?kept.templateId:templates[0]?.id);
  const [checks, setChecks] = useState(kept.checks||{});
  const [notes, setNotes] = useState(kept.notes||{});
  const [photos, setPhotos] = useState(kept.photos||{});
  const [nextDate, setNextDate] = useState(kept.nextDate||"");
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState("");
  // One id for this form, however many times it is sent. A first try can save
  // and lose only its answer, and the server knows the second by its id. Starting the
  // checklist over is a new report, so it takes a new one.
  const [reportId, setReportId] = useState(()=>kept.reportId||newId());
  // Not while it is being sent: a form opened then would carry this one's id, and
  // sending it would replace this report with the next one.
  const form = {property,templateId,checks,notes,photos,nextDate,reportId};
  useEffect(()=>{ draft.current = submitted||saving?{busy:reportId}:form; });
  useEffect(()=>()=>{ if(draft.current.busy) draft.current={}; },[draft]);

  const template = templates.find(t=>t.id===templateId) || templates[0];
  const items = template?.items || [];
  const propertyNames = [...new Set((properties||[]).map(p=>p?.name).filter(Boolean))].sort((a,b)=>a.localeCompare(b));

  const toggle = (id, val) => setChecks(prev => ({...prev, [id]: val}));
  const categories = [...new Set(items.map(i=>i.category))];
  const total = items.length;
  // Counted over the checklist, not the answers: an item can be taken off the
  // template while this form is half filled.
  const done = items.filter(i=>checks[i.id]).length;
  const fails = items.filter(i=>checks[i.id]==="fail").length;
  const pct = total ? Math.round((done/total)*100) : 0;
  const today = new Date().toLocaleDateString("en-CA");
  const passedDate = !!nextDate && nextDate < today;
  const canSubmit = done>0 && !!nextDate && !passedDate && !!property;

  const submit = async () => {
    if (!canSubmit || saving) return;
    setFailed("");
    setSaving(true);
    // Send the whole checklist, not just a tally — which item failed, the
    // inspector's note and its photo are the substance of the report. Wait for
    // the server before leaving the form: closing it first threw the whole
    // checklist away when the save failed.
    const res = await onInspectionDone({
      id: reportId,
      property,
      scope: template?.name || "Inspection",
      passed: done - fails,
      failed: fails,
      nextDate,
      items: items
        .filter(it => checks[it.id])
        .map(it => ({
          label: it.label,
          category: it.category,
          critical: it.critical,
          result: checks[it.id],
          note: notes[it.id] || null,
          photoPath: photos[it.id] || null,
        })),
    }, form);
    setSaving(false);
    if (res && res.ok === false) { setFailed(res.error || "Please try again."); return; }
    setSubmitted(true);
  };

  if (submitted) return (
    <div style={{flex:1,display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:32,gap:16}}>
        <div style={{color:C.done.text}}><Icon name="checkCircle" size={52} strokeWidth={1.5} /></div>
        <div style={{fontSize:18,fontWeight:700,color:C.text,textAlign:"center"}}>Inspection submitted</div>
        <div style={{fontSize:13.5,color:C.muted,textAlign:"center",lineHeight:1.6,maxWidth:260}}>
          Report saved. {fails > 0 ? `${fails} issue${fails>1?"s":""} flagged.` : "No issues found."}
        </div>
        {fails > 0 && (
          <div style={{background:C.urgent.bg,border:`1px solid ${C.urgent.border}`,borderRadius:12,padding:"12px 16px",width:"100%",textAlign:"center"}}>
            <div style={{fontSize:13,fontWeight:700,color:C.urgent.text}}>{fails} item{fails>1?"s":""} need{fails>1?"":"s"} attention</div>
            <div style={{fontSize:11.5,color:C.urgent.text,opacity:.8,marginTop:3}}>Raise a work order for each of these. The report doesn&apos;t create them.</div>
          </div>
        )}
        <div style={{background:C.done.bg,border:`1px solid ${C.done.border}`,borderRadius:12,padding:"12px 16px",width:"100%",textAlign:"center"}}>
          <div style={{fontSize:13,fontWeight:700,color:C.done.text}}>Ready to send to the owner</div>
          <div style={{fontSize:11.5,color:C.done.text,opacity:.85,marginTop:3}}>Next inspection scheduled for {fmtDate(nextDate)}</div>
        </div>
        <button onClick={onDone} style={{width:"100%",background:C.primary,color:"#fff",fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:"none",cursor:"pointer",fontFamily:"inherit",boxShadow:"0 2px 10px rgba(13,27,51,0.28)",marginTop:8}}>See all inspections</button>
      </div>
    </div>
  );

  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← {backLabel}</span>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
          <div>
            <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Unit Inspection</div>
            <div style={{fontSize:12,color:C.muted,marginTop:2}}>{property||"Choose a property"} · {template?.name}</div>
          </div>
          <div style={{textAlign:"right"}}>
            <div style={{fontSize:18,fontWeight:700,color:pct===100?C.done.text:C.primary}}>{pct}%</div>
            <div style={{fontSize:10,color:C.faint}}>{done}/{total} items</div>
          </div>
        </div>
        <div style={{marginTop:10,height:4,background:C.border,borderRadius:2,overflow:"hidden"}}>
          <div style={{height:"100%",width:`${pct}%`,background:pct===100?C.done.bar:C.primary,borderRadius:2,transition:"width .3s"}} />
        </div>
      </div>

      {/* Which property is being inspected. Required — a report that doesn't
          name a real address is worthless as a record. */}
      <div style={{padding:"12px 16px 0"}}>
        <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Property <span style={{color:C.urgent.text}}>*</span></div>
        {propertyNames.length===0 ? (
          <div style={{fontSize:12,color:C.faint,padding:"11px 13px",borderRadius:10,background:"#FAF8F4",border:`1px solid ${C.border}`}}>No properties loaded.</div>
        ) : (
          <select value={property} onChange={e=>setProperty(e.target.value)} style={{width:"100%",border:`1px solid ${property?C.primary:C.border}`,borderRadius:10,padding:"11px 12px",fontSize:13,fontFamily:"inherit",color:property?C.text:C.faint,outline:"none",background:"#fff",appearance:"none"}}>
            <option value="">Select the property inspected…</option>
            {propertyNames.map(n=><option key={n} value={n}>{n}</option>)}
          </select>
        )}
      </div>

      {/* Template picker */}
      <div style={{padding:"12px 16px 0"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:6}}>
          <span style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint}}>Checklist template</span>
          <span onClick={onManageTemplates} style={{fontSize:11.5,fontWeight:700,color:C.primary,cursor:"pointer"}}>Manage templates →</span>
        </div>
        {templatesUnread&&<CouldNotLoad what="the checklists" />}
        <div style={{display:"flex",gap:8}}>
          {templates.map(t=>(
            <div key={t.id} onClick={()=>{setTemplateId(t.id);setChecks({});setNotes({});setPhotos({});setReportId(newId());}} style={{flex:1,padding:"10px 12px",borderRadius:12,cursor:"pointer",border:templateId===t.id?`2px solid ${C.primary}`:`1px solid ${C.border}`,background:templateId===t.id?C.primaryLight:"#fff",boxShadow:templateId===t.id?"0 0 0 3px rgba(13,27,51,0.08)":"none"}}>
              <div style={{fontSize:12.5,fontWeight:700,color:templateId===t.id?C.primary:C.text}}>{t.name}</div>
              <div style={{fontSize:10.5,color:C.faint,marginTop:2}}>{t.items.length} items</div>
            </div>
          ))}
        </div>
      </div>

      <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:14}}>
        {categories.map(cat => (
          <div key={cat}>
            <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:8,paddingLeft:2}}>{cat}</div>
            <div style={{display:"flex",flexDirection:"column",gap:6}}>
              {items.filter(i=>i.category===cat).map(item => {
                const val = checks[item.id];
                return (
                  <div key={item.id} style={{background:"#fff",borderRadius:12,border:`1px solid ${val==="fail"?C.urgent.border:val==="pass"?C.done.border:C.border}`,padding:"11px 13px"}}>
                    <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8}}>
                      <div style={{flex:1}}>
                        <div style={{fontSize:13,fontWeight:500,color:C.text,lineHeight:1.3}}>{item.label}</div>
                        {item.critical && <span style={{fontSize:9,fontWeight:700,color:C.urgent.text,letterSpacing:".06em",textTransform:"uppercase"}}>Critical</span>}
                      </div>
                      <div style={{display:"flex",gap:6,flexShrink:0}}>
                        <div onClick={()=>toggle(item.id,"pass")} style={{width:32,height:32,borderRadius:8,background:val==="pass"?C.done.bg:"#FAF8F4",border:`1.5px solid ${val==="pass"?C.done.bar:C.border}`,display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",fontSize:14}}>✓</div>
                        <div onClick={()=>toggle(item.id,"fail")} style={{width:32,height:32,borderRadius:8,background:val==="fail"?C.urgent.bg:"#FAF8F4",border:`1.5px solid ${val==="fail"?C.urgent.bar:C.border}`,display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer",fontSize:14}}>✗</div>
                      </div>
                    </div>
                    {val==="fail" && (
                      <div style={{marginTop:8}}>
                        <input
                          placeholder="Note the issue..."
                          value={notes[item.id]||""}
                          onChange={e=>setNotes(prev=>({...prev,[item.id]:e.target.value}))}
                          style={{width:"100%",border:`1px solid ${C.urgent.border}`,borderRadius:8,padding:"7px 10px",fontSize:12,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",boxSizing:"border-box",marginBottom:8}}
                        />
                        {/* Single, not multiple: a checklist item is one thing,
                            and the report prints one photo against each. */}
                        <PhotoCapture
                          kind="inspection"
                          tone="urgent"
                          label="Photograph the issue"
                          value={photos[item.id] || null}
                          onChange={(path)=>setPhotos(prev=>{
                            const n={...prev};
                            if(path) n[item.id]=path; else delete n[item.id];
                            return n;
                          })}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {/* Schedule next inspection — required before completion */}
        <div style={{background:"#fff",borderRadius:12,border:`1px solid ${nextDate?C.primary:C.border}`,padding:"13px 14px",boxShadow:"0 1px 2px rgba(16,24,40,0.04)"}}>
          <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:4}}>Schedule next inspection <span style={{color:C.urgent.text}}>*</span></div>
          <div style={{fontSize:11.5,color:C.muted,marginBottom:8,lineHeight:1.4}}>Required before completing. It appears on the report you email to the owner.</div>
          {/* Was a fixed list of four dates that would quietly go stale. */}
          <input type="date" min={today} value={nextDate} onChange={e=>setNextDate(e.target.value)}
            style={{width:"100%",border:`1px solid ${nextDate?C.primary:C.border}`,borderRadius:10,padding:"11px 12px",fontSize:13,fontFamily:"inherit",color:nextDate?C.text:C.faint,outline:"none",background:"#fff",boxSizing:"border-box"}} />
        </div>

        {failed&&(
          <div style={{display:"flex",gap:8,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
            <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>Not saved. {failed} Your answers are still here.</span>
          </div>
        )}

        <button
          onClick={submit}
          disabled={saving}
          style={{width:"100%",background:canSubmit&&!saving?C.primary:"#E5E1D8",color:canSubmit&&!saving?"#fff":C.faint,fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:"none",cursor:canSubmit&&!saving?"pointer":"default",fontFamily:"inherit",marginTop:4,boxShadow:canSubmit&&!saving?"0 2px 10px rgba(13,27,51,0.28)":"none"}}
        >
          {saving?"Saving…":done===0?"Complete checklist to submit":!property?"Choose a property to submit":!nextDate?"Schedule next inspection to submit":passedDate?"The next inspection date has passed":`Complete & confirm (${done}/${total} items)`}
        </button>
      </div>
    </div>
  );
}

// ── INSPECTION TEMPLATES (employee-managed) ──────────────────────────────────
function TemplatesScreen({onBack,templates,templatesUnread,setTemplates,api,onFailed,role,setRole}) {
  const [editing, setEditing] = useState(null); // template being created/edited
  const [busy, setBusy] = useState(null); // id of the one being saved or deleted
  const blankItem = () => ({id:`n${Math.floor(Math.random()*100000)}`, category:"General", label:"", critical:false});

  const startNew  = () => setEditing({id:newId(), name:"", desc:"", items:[blankItem()], isNew:true});
  const startEdit = (t) => setEditing({...t, items:t.items.map(i=>({...i})), isNew:false});
  // Both wait for the server before the list changes. Errors used to be ignored,
  // so a checklist could look saved, or gone, when neither had happened.
  const remove = async (id) => {
    if (busy) return;
    setBusy(id); onFailed("");
    try { await api?.deleteTemplate(id); setTemplates(prev=>prev.filter(t=>t.id!==id)); }
    catch (e) { onFailed(`That checklist wasn't deleted. ${e.message}`); }
    setBusy(null);
  };

  const save = async () => {
    if (busy) return;
    const cleanItems = editing.items.filter(i=>i.label.trim());
    if (!editing.name.trim() || !cleanItems.length) return;
    const rec = {id:editing.id, name:editing.name.trim(), desc:editing.desc.trim(), items:cleanItems};
    setBusy(rec.id); onFailed("");
    try {
      if (editing.isNew) await api?.createTemplate(rec); else await api?.updateTemplate(rec.id, rec);
      setTemplates(prev => editing.isNew ? [...prev, rec] : prev.map(t=>t.id===rec.id?rec:t));
      // The boxes still take typing while this saves. Anything added since he
      // pressed Save stays on screen for another press instead of being lost.
      setEditing(prev => prev===editing ? null : prev?.id===rec.id ? {...prev,isNew:false} : prev);
    } catch (e) { onFailed(`That checklist wasn't saved. ${e.message}`); }
    setBusy(null);
  };

  const setItem = (idx, patch) => setEditing(prev=>({...prev, items:prev.items.map((it,i)=>i===idx?{...it,...patch}:it)}));
  const addItem = () => setEditing(prev=>({...prev, items:[...prev.items, blankItem()]}));
  const delItem = (idx) => setEditing(prev=>({...prev, items:prev.items.filter((_,i)=>i!==idx)}));
  const CATS = ["Exterior","Kitchen","Bathroom","HVAC","Safety","General","Keys"];
  const editorValid = editing && editing.name.trim() && editing.items.some(i=>i.label.trim());

  // ── Editor view ──
  if (editing) return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={()=>setEditing(null)} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← Cancel</span>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>{editing.isNew?"New template":"Edit template"}</div>
      </div>
      <div style={{padding:"14px 16px",display:"flex",flexDirection:"column",gap:14}}>
        <div>
          <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Template name <span style={{color:C.urgent.text}}>*</span></div>
          <input value={editing.name} onChange={e=>setEditing(prev=>({...prev,name:e.target.value}))} placeholder="e.g. Annual Safety Check" style={{width:"100%",border:`1px solid ${C.border}`,borderRadius:10,padding:"11px 13px",fontSize:13.5,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",boxSizing:"border-box"}} />
        </div>
        <div>
          <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
            <span style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint}}>Checklist items</span>
            <span style={{fontSize:11,color:C.faint}}>{editing.items.filter(i=>i.label.trim()).length} items</span>
          </div>
          <div style={{display:"flex",flexDirection:"column",gap:8}}>
            {editing.items.map((it,idx)=>(
              <div key={it.id} style={{background:"#fff",borderRadius:12,border:`1px solid ${C.border}`,padding:"11px 12px"}}>
                <div style={{display:"flex",gap:8,alignItems:"center",marginBottom:8}}>
                  <input value={it.label} onChange={e=>setItem(idx,{label:e.target.value})} placeholder="Item to check…" style={{flex:1,border:`1px solid ${C.border}`,borderRadius:8,padding:"8px 10px",fontSize:12.5,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",boxSizing:"border-box"}} />
                  <span onClick={()=>delItem(idx)} style={{fontSize:16,color:C.faint,cursor:"pointer",flexShrink:0,padding:"0 2px"}}>✕</span>
                </div>
                <div style={{display:"flex",gap:8,alignItems:"center"}}>
                  <select value={it.category} onChange={e=>setItem(idx,{category:e.target.value})} style={{border:`1px solid ${C.border}`,borderRadius:8,padding:"6px 8px",fontSize:11.5,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff"}}>
                    {CATS.map(c=><option key={c} value={c}>{c}</option>)}
                  </select>
                  <div onClick={()=>setItem(idx,{critical:!it.critical})} style={{display:"flex",alignItems:"center",gap:5,cursor:"pointer",padding:"5px 10px",borderRadius:20,border:`1px solid ${it.critical?C.urgent.border:C.border}`,background:it.critical?C.urgent.bg:"#fff"}}>
                    <span style={{width:14,height:14,borderRadius:4,background:it.critical?C.urgent.bar:"#fff",border:`1.5px solid ${it.critical?C.urgent.bar:C.border}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:9,color:"#fff",fontWeight:700}}>{it.critical?"✓":""}</span>
                    <span style={{fontSize:11,fontWeight:600,color:it.critical?C.urgent.text:C.muted}}>Critical</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
          <div onClick={addItem} style={{marginTop:8,display:"flex",alignItems:"center",justifyContent:"center",gap:6,padding:"10px",borderRadius:10,border:`1.5px dashed ${C.border}`,cursor:"pointer",background:"#fff"}}>
            <span style={{fontSize:14,color:C.primary,fontWeight:700}}>+</span>
            <span style={{fontSize:12.5,fontWeight:700,color:C.primary}}>Add item</span>
          </div>
        </div>
        <button onClick={save} disabled={!!busy} style={{width:"100%",background:editorValid&&!busy?C.primary:"#E5E1D8",color:editorValid&&!busy?"#fff":C.faint,fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:"none",cursor:editorValid&&!busy?"pointer":"default",fontFamily:"inherit"}}>
          {busy?"Saving…":editing.isNew?"Create template":"Save changes"}
        </button>
      </div>
    </div>
  );

  // ── List view ──
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 12px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",marginBottom:4}}>
          <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer"}}>← Inspection</span>
          <span style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Templates</span>
          <button onClick={startNew} style={{background:C.primary,color:"#fff",fontSize:12,fontWeight:700,padding:"6px 12px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit"}}>+ New</button>
        </div>
        <div style={{fontSize:11.5,color:C.faint}}>Pre-populated checklists your team can reuse</div>
      </div>
      <div style={{padding:"14px 16px",display:"flex",flexDirection:"column",gap:10}}>
        {templates.map(t=>(
          <div key={t.id} style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
              <div style={{flex:1,minWidth:0,paddingRight:8}}>
                <div style={{fontSize:14,fontWeight:700,color:C.text}}>{t.name}</div>
                <div style={{fontSize:11.5,color:C.muted,marginTop:2}}>{/* Older ones were saved with a count as their description. */}
                  {t.desc&&!/^\d+ items?$/.test(t.desc)?`${t.desc} · `:""}{t.items.length} item{t.items.length===1?"":"s"}</div>
              </div>
              <div style={{display:"flex",gap:6,flexShrink:0}}>
                <button onClick={()=>startEdit(t)} style={{background:C.primaryLight,color:C.primary,fontSize:11.5,fontWeight:700,padding:"6px 12px",borderRadius:20,border:"none",cursor:"pointer",fontFamily:"inherit"}}>Edit</button>
                <button onClick={()=>remove(t.id)} disabled={!!busy} style={{background:C.urgent.bg,color:C.urgent.text,fontSize:11.5,fontWeight:700,padding:"6px 12px",borderRadius:20,border:`1px solid ${C.urgent.border}`,cursor:busy?"default":"pointer",fontFamily:"inherit"}}>{busy===t.id?"Deleting…":"Delete"}</button>
              </div>
            </div>
            <div style={{display:"flex",flexWrap:"wrap",gap:5,marginTop:10}}>
              {[...new Set(t.items.map(i=>i.category))].map(c=>(
                <span key={c} style={{fontSize:10,fontWeight:600,padding:"2px 8px",borderRadius:10,background:"#EDEBE7",color:C.muted}}>{c}</span>
              ))}
            </div>
          </div>
        ))}
        {templatesUnread&&<CouldNotLoad what="the checklists" />}
        {!templatesUnread && templates.length===0 && (
          <div style={{textAlign:"center",padding:"32px 16px",color:C.faint,fontSize:13}}>No templates yet. Tap “+ New” to create one.</div>
        )}
      </div>
    </div>
  );
}

// ── NEW WORK ORDER SCREEN ────────────────────────────────────────────────────
function NewWorkOrderScreen({me,properties,onBack,onSent,onCreated,role,setRole}) {
  // Whether a submitted request genuinely reaches the office. This screen makes
  // the app's strongest promise to a resident, so it must not overstate it.
  const {syncs=true} = useLive();
  const isResident = role==="resident";
  const residentUnit = me?.entity?.unit && me.entity.unit !== "Pending assignment" ? me.entity.unit : "";
  const residentAddr = me?.entity?.address && !["—","-"].includes(me.entity.address) ? me.entity.address : "";
  // A resident's request is filed against their own lease by the server, from
  // their session, whatever this screen says. So they are shown their home
  // rather than asked to pick it: the picker they used to get listed property
  // names that didn't always match their own address, and one resident had to
  // choose a stranger's building and explain in capitals that theirs was missing.
  const residentLinked = me?.entity?.leaseId != null;
  const [title,setTitle]       = useState("");
  const [category,setCategory] = useState("");
  const [urgency,setUrgency]   = useState("");
  const [notes,setNotes]       = useState("");
  const [photos,setPhotos]     = useState([]); // storage paths once uploaded
  const [warning,setWarning]   = useState("");
  const [submitted,setSubmitted] = useState(false);
  const [saving,setSaving]       = useState(false);
  const [failed,setFailed]       = useState("");
  const leave = useLeaveTimer(onSent);
  // Staff file on someone's behalf, so they must name the unit and its current
  // tenant — Buildium refuses a request without both. Residents supply them
  // from their own session and never see this.
  const [propertyId,setPropertyId] = useState("");
  const [tenancy,setTenancy]       = useState(null);
  const [units,setUnits]           = useState([]);
  const [unitsState,setUnitsState] = useState("idle"); // idle | loading | ready | error
  const [unitsError,setUnitsError] = useState("");

  const categories = ["HVAC","Plumbing","Electrical","Security","General","Inspection","Move-out","Landscaping"];
  const urgencies  = [{key:"urgent",label:"Urgent — same day",color:C.urgent},{key:"pending",label:"Standard — within 3 days",color:C.pending},{key:"scheduled",label:"Can wait — schedule it",color:C.scheduled}];
  // Staff pick by id, because the occupancy lookup is keyed on it.
  const propertyOptions = (properties||[])
    .filter(p=>p&&p.name!=null&&p.id!=null)
    .slice()
    .sort((a,b)=>String(a.name).localeCompare(String(b.name)));
  const selectedProperty = propertyOptions.find(p=>String(p.id)===String(propertyId)) || null;

  useEffect(()=>{
    if (isResident || !propertyId) { setUnits([]); setUnitsState("idle"); setUnitsError(""); return; }
    let alive = true;
    setUnitsState("loading"); setUnitsError(""); setUnits([]); setTenancy(null);
    fetch(`/api/buildium/occupancy?propertyId=${encodeURIComponent(propertyId)}`,{cache:"no-store"})
      .then(async r=>{ const j=await r.json().catch(()=>({})); if(!r.ok) throw new Error(j.error||`Couldn't load units (${r.status})`); return j; })
      .then(j=>{ if(!alive) return; setUnits(j.units||[]); setUnitsState("ready"); })
      .catch(e=>{ if(!alive) return; setUnitsError(e.message); setUnitsState("error"); });
    return ()=>{ alive=false; };
  },[propertyId,isResident]);

  // The description is what the office and the vendor actually work from:
  // Buildium copies it into the work order. It used to be optional and sat at the
  // bottom, so requests reached the office as a bare title like "Leaking" plus a
  // filler line. A short floor, because "Leaking" is a title, not a description.
  const DETAILS_MIN = 10;
  const detailsOk = notes.trim().length >= DETAILS_MIN;
  const canSubmit = isResident
    ? Boolean(residentLinked && title.trim() && detailsOk && category && urgency)
    : Boolean(title.trim() && detailsOk && selectedProperty && tenancy && category && urgency);

  const submit = async () => {
    if (!canSubmit || saving) return;
    setFailed("");
    setSaving(true);
    const newOrder = {
      id: `WO-${String(Math.floor(Math.random()*9000)+1000)}`,
      title: title.trim(),
      unit: isResident ? residentUnit : (tenancy?.unitNumber ? `Unit ${tenancy.unitNumber}` : ""),
      address: isResident ? residentAddr : (selectedProperty?.name || ""),
      status: urgency,
      vendorId: null,
      reported: "Just now",
      category,
      residentName: isResident ? (me?.entity?.name || me?.email || null) : (tenancy?.tenantName || null),
      notes: notes.trim(),
      // Already uploaded by PhotoCapture; the route links the paths to the ticket.
      photos,
      // Buildium files a maintenance request against a lease and the tenant
      // raising it. A resident's pair is taken from their session server-side;
      // staff send the pair they selected, which the route re-validates.
      ...(isResident ? {} : { leaseId: tenancy?.leaseId ?? null, residentId: tenancy?.tenantId ?? null }),
    };
    // Wait for the server before claiming anything. Confirming first and checking
    // later is how a resident ends up believing the office has a request it never
    // received.
    const res = await onCreated(newOrder);
    setSaving(false);
    if (res && res.ok === false) {
      setFailed(res.error || "We couldn't send that request. Please try again.");
      return;
    }
    setWarning(res?.warning || "");
    setSubmitted(true);
    // Give a warning time to be read; a clean success can move on quickly.
    leave(res?.warning ? 4500 : 1600);
  };

  if (submitted) return (
    <div style={{flex:1,display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",padding:32,gap:12}}>
        <div style={{color:C.primary}}><Icon name="wrench" size={46} strokeWidth={1.5} /></div>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>
          {isResident ? (syncs?"Request sent":"Request saved") : (syncs?"Work order created":"Work order saved")}
        </div>
        <div style={{fontSize:13,color:C.muted,textAlign:"center",lineHeight:1.6,overflowWrap:"anywhere"}}>
          {isResident
            ? (syncs
                ? `"${title}" has gone to Stephen Fleming Realty. You'll be notified when a vendor is assigned.`
                : <>&quot;{title}&quot; is saved in your list, but requests don&apos;t reach the office through the app yet — if this is urgent, <CallOffice label="call Stephen Fleming Realty" />.</>)
            : (syncs
                ? `${title} has been logged in Buildium and is visible in the orders list.`
                : `${title} is visible in the orders list on this device only — it has not been logged in Buildium.`)}
        </div>
        {warning&&(
          <div style={{background:C.urgent.bg,border:`1px solid ${C.urgent.border}`,borderRadius:12,padding:"12px 16px",fontSize:12.5,color:C.urgent.text,textAlign:"center",lineHeight:1.5}}>{warning}</div>
        )}
      </div>
    </div>
  );

  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← Cancel</span>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>{isResident?"Submit a request":"New work order"}</div>
        {isResident&&syncs&&<div style={{fontSize:11.5,color:C.faint,marginTop:2}}>Goes directly to your property manager</div>}
      </div>

      <div style={{padding:"14px 16px",display:"flex",flexDirection:"column",gap:14}}>

        {/* The staff name here used to be hardcoded demo fiction, and the promise
            was made whether or not requests actually reach anyone. */}
        {isResident&&syncs&&(
          <div style={{display:"flex",alignItems:"center",gap:10,padding:"11px 13px",borderRadius:12,background:C.primaryLight,border:`1px solid ${C.primary}22`}}>
            <Icon name="building" size={17} style={{color:C.primary}} />
            <span style={{fontSize:11.5,color:C.primary,fontWeight:600,lineHeight:1.4}}>Stephen Fleming Realty will receive this request and assign a vendor.</span>
          </div>
        )}
        {isResident&&!syncs&&(
          <div style={{display:"flex",alignItems:"flex-start",gap:10,padding:"11px 13px",borderRadius:12,background:C.pending.bg,border:`1px solid ${C.pending.border}`}}>
            <Icon name="warning" size={17} style={{color:C.pending.text,marginTop:1,flexShrink:0}} />
            <span style={{fontSize:11.5,color:C.pending.text,fontWeight:600,lineHeight:1.4}}>Requests don&apos;t reach the office through the app yet. This will be saved to your list — for anything urgent, <CallOffice label="call Stephen Fleming Realty" />.</span>
          </div>
        )}

        {/* Title */}
        <div>
          <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Issue title <span style={{color:C.urgent.text}}>*</span></div>
          <input value={title} onChange={e=>setTitle(e.target.value)} placeholder="e.g. HVAC not cooling, Leaking faucet..." style={{width:"100%",border:`1px solid ${C.border}`,borderRadius:12,padding:"12px 14px",fontSize:13.5,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",boxSizing:"border-box"}} />
        </div>

        {/* The details. Straight under the title because this is the part the
            vendor reads; Buildium copies it into the work order. */}
        <div>
          <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>{isResident?"Describe the problem":"Work to be done"} <span style={{color:C.urgent.text}}>*</span></div>
          <textarea
            value={notes}
            onChange={e=>setNotes(e.target.value)}
            placeholder={isResident
              ? "What's wrong, where in your home, and when it started. e.g. The kitchen sink drips under the cabinet, since Monday."
              : "What the vendor needs to do, e.g. Replace the leaking supply line under the kitchen sink."}
            rows={4}
            style={{width:"100%",border:`1px solid ${notes.trim()&&!detailsOk?C.pending.border:C.border}`,borderRadius:12,padding:"12px 14px",fontSize:13,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",resize:"none",boxSizing:"border-box"}}
          />
          <div style={{fontSize:11,color:notes.trim()&&!detailsOk?C.pending.text:C.faint,marginTop:5,lineHeight:1.4}}>
            {notes.trim()&&!detailsOk
              ? "A little more detail, please. A sentence or two is plenty."
              : (isResident?"This goes to the vendor, so the more specific the better.":"This is copied into the work order the vendor sees.")}
          </div>
        </div>

        {/* Where. A resident is shown their own home from their lease; there is
            nothing to pick. Staff are filing on someone else's behalf, and
            Buildium refuses a maintenance request that doesn't name a lease and
            the tenant raising it, so they pick a real occupied unit rather than
            typing free text that would be rejected. */}
        {isResident ? (
          residentLinked ? (
            <div>
              <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Your home</div>
              <div style={{display:"flex",alignItems:"center",gap:10,padding:"11px 13px",borderRadius:12,background:"#fff",border:`1px solid ${C.border}`}}>
                <Icon name="building" size={17} style={{color:C.primary,flexShrink:0}} />
                <span style={{fontSize:13,color:C.text,lineHeight:1.4,overflowWrap:"anywhere"}}>
                  {[residentAddr, residentUnit].filter(Boolean).join(", ") || "The home on your lease"}
                </span>
              </div>
              <div style={{fontSize:11,color:C.faint,marginTop:5,lineHeight:1.4}}>Filed against your lease automatically.</div>
            </div>
          ) : (
            <div style={{display:"flex",alignItems:"flex-start",gap:10,padding:"11px 13px",borderRadius:12,background:C.pending.bg,border:`1px solid ${C.pending.border}`}}>
              <Icon name="warning" size={17} style={{color:C.pending.text,marginTop:1,flexShrink:0}} />
              <span style={{fontSize:11.5,color:C.pending.text,fontWeight:600,lineHeight:1.4}}>
                Your account isn&apos;t linked to your home yet, so a request can&apos;t reach the office from the app. <CallOffice label="Call Stephen Fleming Realty" /> and they can link it.
              </span>
            </div>
          )
        ) : (
        <>
          <div>
            <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Property <span style={{color:C.urgent.text}}>*</span></div>
            <select value={propertyId} onChange={e=>setPropertyId(e.target.value)} style={{width:"100%",border:`1px solid ${propertyId?C.primary:C.border}`,borderRadius:12,padding:"12px 12px",fontSize:13,fontFamily:"inherit",color:propertyId?C.text:C.faint,outline:"none",background:"#fff",appearance:"none"}}>
              <option value="">Select a property…</option>
              {propertyOptions.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Unit &amp; resident <span style={{color:C.urgent.text}}>*</span></div>
            {!propertyId ? (
              <div style={{fontSize:12,color:C.faint,padding:"11px 13px",borderRadius:12,background:"#FAF8F4",border:`1px solid ${C.border}`}}>Choose a property first.</div>
            ) : unitsState==="loading" ? (
              <div style={{fontSize:12,color:C.faint,padding:"11px 13px",borderRadius:12,background:"#FAF8F4",border:`1px solid ${C.border}`}}>Loading units…</div>
            ) : unitsState==="error" ? (
              <div style={{display:"flex",gap:9,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
                <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
                <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45,overflowWrap:"anywhere"}}>{unitsError}</span>
              </div>
            ) : units.length===0 ? (
              <div style={{display:"flex",gap:9,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:C.pending.bg,border:`1px solid ${C.pending.border}`}}>
                <Icon name="warning" size={16} style={{color:C.pending.text,marginTop:1,flexShrink:0}} />
                <span style={{fontSize:11.5,color:C.pending.text,lineHeight:1.45}}>
                  No active tenancy at {selectedProperty?.name||"this property"}. Buildium files maintenance against a resident&apos;s lease, so a vacant unit has to be logged in Buildium directly for now.
                </span>
              </div>
            ) : (
              <select
                value={tenancy?`${tenancy.leaseId}:${tenancy.tenantId}`:""}
                onChange={e=>setTenancy(units.find(u=>`${u.leaseId}:${u.tenantId}`===e.target.value)||null)}
                style={{width:"100%",border:`1px solid ${tenancy?C.primary:C.border}`,borderRadius:12,padding:"12px 12px",fontSize:13,fontFamily:"inherit",color:tenancy?C.text:C.faint,outline:"none",background:"#fff",appearance:"none"}}
              >
                <option value="">Select a unit… ({units.length} occupied)</option>
                {units.map(u=>(
                  <option key={`${u.leaseId}:${u.tenantId}`} value={`${u.leaseId}:${u.tenantId}`}>
                    {u.unitNumber?`Unit ${u.unitNumber}`:"Unit —"} · {u.tenantName}
                  </option>
                ))}
              </select>
            )}
            {tenancy&&(
              <div style={{fontSize:11,color:C.faint,marginTop:6,lineHeight:1.45}}>
                Filed for <b style={{color:C.text}}>{tenancy.tenantName}</b>{tenancy.unitNumber?` in Unit ${tenancy.unitNumber}`:""}.
              </div>
            )}
          </div>
        </>
        )}

        {/* Category */}
        <div>
          <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:8}}>Category <span style={{color:C.urgent.text}}>*</span></div>
          <div style={{display:"flex",flexWrap:"wrap",gap:7}}>
            {categories.map(c=>(
              <div key={c} onClick={()=>setCategory(c)} style={{padding:"7px 14px",borderRadius:20,border:category===c?`2px solid ${C.primary}`:`1px solid ${C.border}`,background:category===c?C.primaryLight:"#fff",color:category===c?C.primary:C.muted,fontSize:12.5,fontWeight:category===c?700:500,cursor:"pointer"}}>
                {c}
              </div>
            ))}
          </div>
        </div>

        {/* Urgency */}
        <div>
          <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:8}}>Priority <span style={{color:C.urgent.text}}>*</span></div>
          <div style={{display:"flex",flexDirection:"column",gap:7}}>
            {urgencies.map(u=>(
              <div key={u.key} onClick={()=>setUrgency(u.key)} style={{padding:"11px 14px",borderRadius:12,border:urgency===u.key?`2px solid ${u.color.bar}`:`1px solid ${C.border}`,background:urgency===u.key?u.color.bg:"#fff",cursor:"pointer",display:"flex",alignItems:"center",gap:10}}>
                <div style={{width:10,height:10,borderRadius:"50%",background:u.color.bar,flexShrink:0}} />
                <span style={{fontSize:13,fontWeight:urgency===u.key?700:500,color:urgency===u.key?u.color.text:C.text}}>{u.label}</span>
                {urgency===u.key && <span style={{marginLeft:"auto",fontSize:12,color:u.color.text}}>✓</span>}
              </div>
            ))}
          </div>
        </div>

        {/* The photos of the problem. Optional, but they are the single most
            useful thing a resident can add, and the App Store build's camera is
            here. Plural, because a leak and the ceiling stain under it are two
            pictures and the office needs both. */}
        <div>
          <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Photos <span style={{fontWeight:500,textTransform:"none",letterSpacing:0}}>(optional)</span></div>
          <PhotoCapture kind="request" label="Add photos of the problem" multiple value={photos} onChange={(paths)=>setPhotos(paths||[])} disabled={saving} />
        </div>

        {failed && (
          <div style={{background:"#FEF2F2",border:"1px solid #FECACA",borderRadius:12,padding:"11px 13px",display:"flex",gap:10,alignItems:"flex-start"}}>
            <Icon name="warning" size={17} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <div style={{minWidth:0}}>
              <div style={{fontSize:12.5,fontWeight:700,color:"#B91C1C",marginBottom:2}}>{isResident?"Not sent":"Not saved"}</div>
              <div style={{fontSize:11.5,color:"#B91C1C",opacity:.9,lineHeight:1.45,wordBreak:"break-word"}}>{failed}</div>
            </div>
          </div>
        )}

        <button onClick={submit} disabled={!canSubmit||saving} style={{width:"100%",background:canSubmit&&!saving?C.primary:"#E5E1D8",color:canSubmit&&!saving?"#fff":C.faint,fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:"none",cursor:canSubmit&&!saving?"pointer":"default",fontFamily:"inherit"}}>
          {saving ? "Sending…" : canSubmit ? (isResident?"Send request →":"Create work order →") : (isResident && !residentLinked ? "Call the office to link your home" : "Fill in required fields")}
        </button>
      </div>
    </div>
  );
}

// ── VENDOR HOME ───────────────────────────────────────────────────────────────
function VendorHome({me,orders,onOrder,role,setRole}) {
  // No default: this used to fall back to vendor id 1, so any vendor account
  // without a linked Buildium vendor record would have been shown that vendor's
  // jobs. The server already scopes by the same id, which contained it — but the
  // fallback should never have been there.
  const myVendorId = me?.entity?.vendorId ?? null;
  // vendor sees orders assigned to their own vendor id (identity-driven)
  const myJobs = myVendorId==null ? [] : orders.filter(o=>o.vendorId===myVendorId);
  const active = myJobs.filter(o=>["urgent","pending","scheduled"].includes(o.status));
  const review = myJobs.filter(o=>o.status==="review");
  const done = myJobs.filter(o=>o.status==="done");
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"18px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <div style={{fontSize:12,color:C.faint,fontWeight:500,marginBottom:2}}>{greeting()} 👋</div>
        <div style={{fontSize:25,fontWeight:600,color:C.text,letterSpacing:"-.005em",fontFamily:C.display,lineHeight:1.15}}>{me?.entity?.name || me?.email || "Vendor"}</div>
        {/* Was hardcoded to "5 active jobs" regardless of the real number. */}
        <div style={{fontSize:11.5,color:C.faint,marginTop:1}}>{active.length} active {active.length===1?"job":"jobs"} from Stephen Fleming Realty</div>
      </div>
      <div style={{margin:"16px 16px 0",background:"#fff",borderRadius:18,padding:"16px",border:`1px solid ${C.border}`,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:C.faint,marginBottom:10}}>My jobs</div>
        <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
          {[{n:active.length,label:"Active",...C.pending},{n:review.length,label:"In review",...C.review},{n:done.length,label:"Done",...C.done}].map(s=>(
            <div key={s.label} style={{textAlign:"center",padding:"8px 6px",borderRadius:10,background:s.bg,border:`1px solid ${s.border}`}}>
              <div style={{fontSize:26,fontWeight:600,color:s.text,lineHeight:1,fontFamily:C.display}}>{s.n}</div>
              <div style={{fontSize:10,fontWeight:600,color:s.text,marginTop:2}}>{s.label}</div>
            </div>
          ))}
        </div>
      </div>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",padding:"20px 16px 10px"}}>
        <span style={{fontSize:15,fontWeight:700,color:C.text,letterSpacing:"-.01em"}}>Jobs to complete</span>
        <span style={{fontSize:11,color:C.faint}}>{active.length} active</span>
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:10,padding:"0 16px 20px"}}>
        {myJobs.length===0&&(
          <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"16px",textAlign:"center"}}>
            <div style={{fontSize:12.5,fontWeight:600,color:C.text,marginBottom:3}}>No jobs assigned</div>
            <div style={{fontSize:11.5,color:C.faint,lineHeight:1.5}}>
              {myVendorId==null
                ? "Your account isn't linked to a vendor record yet. Stephen Fleming Realty can connect it."
                : "Nothing is assigned to you right now. New jobs will appear here."}
            </div>
          </div>
        )}
        {myJobs.map(o=>(
          <div key={o.id} className="fl-rise fl-card" onClick={()=>onOrder(o)} style={{background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,overflow:"hidden",cursor:"pointer",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
            <div style={{padding:"12px 14px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",marginBottom:4}}>
                <div style={{fontSize:13.5,fontWeight:700,color:C.text,flex:1,paddingRight:8,lineHeight:1.3}}>{o.title}</div>
                <Badge status={o.status} />
              </div>
              <div style={{fontSize:11.5,color:C.muted,marginBottom:8}}>{[o.address,o.unit,o.reported].filter(Boolean).join(" · ")}</div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                <span style={{fontSize:11,color:C.faint}}>{o.category}</span>
                <span style={{fontSize:11,color:o.status==="done"?C.done.text:o.status==="review"?C.review.text:C.primary,fontWeight:600}}>
                  {o.status==="done"?"Closed":o.status==="review"?"In review":"Complete job →"}
                </span>
              </div>
            </div>
            <div style={{height:3,background:SM[o.status].bar}} />
          </div>
        ))}
      </div>
    </div>
  );
}

// ── APPLICANT HOME ──────────────────────────────────────────────────────────
function ApplicantHome({me,applicationsEnabled=true,role,setRole}) {
  const [coEmail,setCoEmail]=useState("");
  const [invited,setInvited]=useState(false);
  const invite=()=>{ if(coEmail.trim()) setInvited(true); };
  const applicantName = me?.entity?.name || me?.email || "Applicant";
  const firstName = String(applicantName).split(" ")[0];
  const steps = [
    {label:"Application submitted",done:true, date:"Jun 5"},
    {label:"Documents verified",   done:true, date:"Jun 6"},
    {label:"Background check",      done:true, date:"Jun 8"},
    {label:"Under review",          done:false,date:"In progress",active:true},
    {label:"Decision",             done:false,date:"Pending"},
    {label:"Move-in scheduling",    done:false,date:"Pending"},
  ];
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"18px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        {/* Name and reference were hardcoded to the demo applicant. */}
        <div style={{fontSize:12,color:C.faint,fontWeight:500,marginBottom:2}}>Hi {firstName} 👋</div>
        <div style={{fontSize:25,fontWeight:600,color:C.text,letterSpacing:"-.005em",fontFamily:C.display,lineHeight:1.15}}>{applicantName}</div>
        {applicationsEnabled&&<div style={{fontSize:11.5,color:C.faint,marginTop:1}}>Application #APP-2026-0142</div>}
      </div>

      {/* There is no application backend. Everything below — the reference
          number, the property, the rent, the progress timeline — is seeded
          example content, so a real applicant must be told that rather than
          being shown someone else's application as their own. */}
      {!applicationsEnabled&&(
        <div style={{margin:"16px 16px 0",background:C.pending.bg,border:`1px solid ${C.pending.border}`,borderRadius:16,padding:"14px 16px",display:"flex",gap:12,alignItems:"flex-start"}}>
          <Icon name="info" size={18} style={{color:C.pending.text,marginTop:1,flexShrink:0}} />
          <div>
            <div style={{fontSize:13,fontWeight:700,color:C.pending.text,marginBottom:3}}>Application tracking isn&apos;t live yet</div>
            <div style={{fontSize:12,color:C.pending.text,opacity:.9,lineHeight:1.5}}>
              The progress below is an example of how this will look — it is not your application. Please contact Stephen Fleming Realty for the status of yours.
            </div>
          </div>
        </div>
      )}

      {/* Status banner */}
      <div style={{margin:"16px 16px 0",background:"linear-gradient(135deg,#0958D9,#3B82F6)",borderRadius:18,padding:"18px",color:"#fff",boxShadow:"0 6px 20px rgba(9,88,217,0.28)"}}>
        <div style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",opacity:.8,marginBottom:4}}>Application status</div>
        <div style={{fontSize:18,fontWeight:700,marginBottom:2}}>Under Review</div>
        <div style={{fontSize:12,opacity:.85}}>330 Pine Ave, Unit 2C · $1,200/mo</div>
      </div>

      {/* Verification email confirmation */}
      <div style={{margin:"12px 16px 0",background:"#fff",borderRadius:16,border:`1px solid ${C.done.border}`,padding:"13px 14px",display:"flex",alignItems:"center",gap:12,boxShadow:"0 1px 2px rgba(16,24,40,0.04)"}}>
        <div style={{width:36,height:36,borderRadius:10,background:C.done.bg,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><Icon name="envelope" size={18} style={{color:C.done.text}} /></div>
        <div style={{flex:1,minWidth:0}}>
          <div style={{fontSize:13,fontWeight:700,color:C.text}}>Email verified ✓</div>
          {/* Was hardcoded to the demo applicant's address. */}
          <div style={{fontSize:11.5,color:C.faint,marginTop:1,overflowWrap:"anywhere"}}>Verification sent to {me?.email||"your email"} on submission</div>
        </div>
      </div>

      {/* Invite an additional applicant */}
      <div style={{margin:"12px 16px 0",background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{display:"flex",alignItems:"center",gap:10,marginBottom:invited?0:10}}>
          <div style={{width:36,height:36,borderRadius:10,background:C.primaryLight,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}><Icon name="users" size={18} style={{color:C.primary}} /></div>
          <div style={{flex:1}}>
            <div style={{fontSize:13,fontWeight:700,color:C.text}}>Add a co-applicant</div>
            <div style={{fontSize:11.5,color:C.faint,marginTop:1}}>Applying with a roommate or partner? Invite them.</div>
          </div>
        </div>
        {invited ? (
          // Nothing is actually sent — there is no invitation backend. Claiming
          // "Invitation sent" left someone waiting on an email that was never
          // going to arrive.
          applicationsEnabled ? (
            <div style={{marginTop:10,display:"flex",alignItems:"center",gap:8,padding:"10px 12px",borderRadius:10,background:C.done.bg,border:`1px solid ${C.done.border}`}}>
              <span style={{fontSize:14}}>✓</span>
              <span style={{fontSize:12,fontWeight:600,color:C.done.text}}>Invitation sent to {coEmail}</span>
            </div>
          ) : (
            <div style={{marginTop:10,display:"flex",alignItems:"flex-start",gap:8,padding:"10px 12px",borderRadius:10,background:C.pending.bg,border:`1px solid ${C.pending.border}`}}>
              <Icon name="warning" size={15} style={{color:C.pending.text,marginTop:1,flexShrink:0}} />
              <span style={{fontSize:11.5,fontWeight:600,color:C.pending.text,lineHeight:1.45,overflowWrap:"anywhere"}}>
                Co-applicant invitations aren&apos;t connected yet, so nothing was sent to {coEmail}. Please give their details to Stephen Fleming Realty directly.
              </span>
            </div>
          )
        ) : (
          <div style={{display:"flex",gap:8}}>
            <input value={coEmail} onChange={e=>setCoEmail(e.target.value)} onKeyDown={e=>e.key==="Enter"&&invite()} placeholder="co-applicant@email.com" style={{flex:1,border:`1px solid ${C.border}`,borderRadius:10,padding:"10px 12px",fontSize:12.5,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",boxSizing:"border-box"}} />
            <button onClick={invite} style={{background:coEmail.trim()?C.primary:C.border,color:coEmail.trim()?"#fff":C.faint,fontSize:12.5,fontWeight:700,padding:"10px 14px",borderRadius:10,border:"none",cursor:coEmail.trim()?"pointer":"default",fontFamily:"inherit",flexShrink:0}}>Invite</button>
          </div>
        )}
      </div>

      {/* Progress tracker */}
      <div style={{margin:"16px 16px 0",background:"#fff",borderRadius:18,padding:"18px",border:`1px solid ${C.border}`,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{fontSize:10,fontWeight:700,letterSpacing:".14em",textTransform:"uppercase",color:C.faint,marginBottom:14}}>Your progress</div>
        {steps.map((s,i)=>(
          <div key={i} style={{display:"flex",gap:12,alignItems:"flex-start",marginBottom:i<steps.length-1?14:0}}>
            <div style={{display:"flex",flexDirection:"column",alignItems:"center",flexShrink:0}}>
              <div style={{width:22,height:22,borderRadius:"50%",background:s.done?C.done.bar:s.active?"#0958D9":C.border,display:"flex",alignItems:"center",justifyContent:"center",boxShadow:s.active?"0 0 0 4px #EFF6FF":"none"}}>
                {s.done&&<span style={{fontSize:11,color:"#fff",fontWeight:700}}>✓</span>}
                {s.active&&<div style={{width:7,height:7,borderRadius:"50%",background:"#fff"}} />}
              </div>
              {i<steps.length-1&&<div style={{width:2,height:20,background:s.done?C.done.bar:C.border,marginTop:3}} />}
            </div>
            <div style={{paddingTop:1,flex:1}}>
              <div style={{fontSize:13.5,fontWeight:s.done||s.active?600:400,color:s.done||s.active?C.text:C.faint}}>{s.label}</div>
              <div style={{fontSize:11.5,color:s.active?"#0958D9":C.faint,fontWeight:s.active?600:400}}>{s.date}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Notifications toggle */}
      <div style={{margin:"16px 16px 20px",background:"#fff",borderRadius:16,border:`1px solid ${C.border}`,padding:"14px 16px",display:"flex",alignItems:"center",gap:12,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)"}}>
        <div style={{width:36,height:36,borderRadius:10,background:"#EFF6FF",display:"flex",alignItems:"center",justifyContent:"center"}}><Icon name="bell" size={18} style={{color:"#0958D9"}} /></div>
        {/* The toggle is decorative and no texts are sent. Promising an SMS on a
            decision is the kind of thing someone waits on. */}
        <div style={{flex:1}}>
          <div style={{fontSize:13,fontWeight:700,color:C.text}}>{applicationsEnabled?"Notifications on":"Notifications not set up"}</div>
          <div style={{fontSize:11.5,color:C.faint}}>{applicationsEnabled?"We'll text you the moment there's a decision":"Stephen Fleming Realty will contact you directly with a decision"}</div>
        </div>
        <div style={{width:40,height:24,borderRadius:12,background:applicationsEnabled?C.done.bar:C.border,position:"relative",flexShrink:0}}>
          <div style={{position:"absolute",top:2,[applicationsEnabled?"right":"left"]:2,width:20,height:20,borderRadius:"50%",background:"#fff"}} />
        </div>
      </div>
    </div>
  );
}

// ── OWNER REPORT ──────────────────────────────────────────────────────────────
// The "Owner report" quick action used to navigate to the Profile screen and do
// nothing at all, which promised something the app could not deliver. It now
// sends a real update to whoever Buildium records as the owner of a property.
// The resident rollout.
//
// Everything else in this app is used by someone who already knows it exists.
// This is the screen that makes that true: it emails residents their invitation
// in batches and then shows how many actually signed in, which is the only
// number that says whether the launch worked.
//
// Batches, not one big send, because the mail provider caps the day and because
// a pilot on one property tells you whether the wording lands before 600 people
// read it.
function RolloutScreen({onBack,role,setRole}) {
  const [data,setData]=useState(null);
  const [error,setError]=useState("");
  const [pick,setPick]=useState("");            // "" = every property
  const [state,setState]=useState(null);        // null | "sending" | {sent,failed,...} | {error}

  const load=()=>{
    fetch("/api/invites",{cache:"no-store"}).then(r=>r.json()).then(j=>{
      if(j.error) setError(j.error); else { setData(j); setError(""); }
    }).catch(()=>setError("Couldn't load the resident list."));
  };
  useEffect(load,[]);

  const chosen=(data?.properties||[]).find(p=>String(p.id)===String(pick));
  // What the next batch would actually send to, which is not the same as the
  // group size once some of it has already gone out.
  const pending=chosen?chosen.new+chosen.failed:(data?(data.tally.new+data.tally.failed):0);
  const batch=Math.min(pending,data?.dailyCap||100);
  const canSend=Boolean(batch&&data?.emailReady&&data?.sendingEnabled&&state!=="sending");

  const post=async(body,after)=>{
    setState("sending");
    try{
      const r=await fetch("/api/invites",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const j=await r.json().catch(()=>({}));
      setState(r.ok?j:{error:j.error||`Couldn't send (${r.status})`});
      if(r.ok&&after) after();
    }catch(e){ setState({error:e.message}); }
  };
  const send=()=>{ if(batch) post({propertyId:pick||null,limit:batch},load); };
  const preview=()=>post({preview:true});

  const stat=(label,value,tone)=>(
    <div style={{flex:1,background:"#fff",border:`1px solid ${tone?tone.border:C.border}`,borderRadius:14,padding:"11px 12px"}}>
      <div style={{fontSize:21,fontWeight:700,color:tone?tone.text:C.text,fontFamily:C.display,lineHeight:1.1}}>{value}</div>
      <div style={{fontSize:10,fontWeight:700,textTransform:"uppercase",letterSpacing:".09em",color:C.faint,marginTop:3}}>{label}</div>
    </div>
  );

  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← Home</span>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Invite residents</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:2}}>
          {data?`${data.counts.reachable} of ${data.counts.current} current residents have an email on file`:"Loading the resident list…"}
        </div>
      </div>

      <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:14}}>
        {error&&(
          <div style={{display:"flex",gap:9,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
            <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>{error}</span>
          </div>
        )}

        {data&&(
          <>
            <div style={{display:"flex",gap:8}}>
              {stat("Not yet asked",data.tally.new)}
              {stat("Invited",data.tally.invited)}
              {stat("Signed in",data.tally.joined,C.done)}
            </div>

            {/* Signing in is the only one of those three that means anything.
                Said plainly so nobody reports "we invited everyone" as success. */}
            {data.tally.invited>0&&(
              <div style={{fontSize:11.5,color:C.muted,lineHeight:1.5}}>
                {data.tally.joined} of the {data.tally.invited+data.tally.joined} residents invited so far have signed in
                {data.tally.invited+data.tally.joined>0&&` (${Math.round(100*data.tally.joined/(data.tally.invited+data.tally.joined))}%)`}.
              </div>
            )}

            {data.counts.withoutEmail>0&&(
              <div style={{display:"flex",gap:10,alignItems:"flex-start",background:C.pending.bg,border:`1px solid ${C.pending.border}`,borderRadius:14,padding:"11px 13px"}}>
                <Icon name="info" size={16} style={{color:C.pending.text,marginTop:1,flexShrink:0}} />
                <div style={{fontSize:11.5,color:C.pending.text,lineHeight:1.5}}>
                  <b>{data.counts.withoutEmail} residents have no email address in Buildium</b> and cannot use the app at all.
                  Adding them is office work, and it is worth starting before the full rollout.
                </div>
              </div>
            )}

            {!data.emailReady&&(
              <div style={{display:"flex",gap:10,alignItems:"flex-start",background:"#FEF2F2",border:"1px solid #FECACA",borderRadius:14,padding:"11px 13px"}}>
                <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
                <div style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.5}}>Email isn&apos;t configured on this deployment, so nothing can be sent yet.</div>
              </div>
            )}

            {data.emailReady&&!data.sendingEnabled&&(
              <div style={{display:"flex",gap:10,alignItems:"flex-start",background:C.pending.bg,border:`1px solid ${C.pending.border}`,borderRadius:14,padding:"11px 13px"}}>
                <Icon name="warning" size={16} style={{color:C.pending.text,marginTop:1,flexShrink:0}} />
                <div style={{fontSize:11.5,color:C.pending.text,lineHeight:1.5}}>
                  <b>Sending is switched off.</b> The numbers below are real, but no resident will be emailed until Stephen Fleming Realty has approved the rollout and the switch is turned on.
                </div>
              </div>
            )}

            <div>
              <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Who to invite</div>
              <select value={pick} onChange={e=>{setPick(e.target.value);setState(null);}}
                style={{width:"100%",border:`1px solid ${pick?C.primary:C.border}`,borderRadius:11,padding:"12px",fontSize:13,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",appearance:"none"}}>
                <option value="">Every property — {data.tally.new+data.tally.failed} still to ask</option>
                {data.properties.map(p=>(
                  <option key={p.id} value={p.id}>{p.name} — {p.new+p.failed} of {p.reachable} still to ask</option>
                ))}
              </select>
              {/* Start on one property. A wording problem found at 600 is not a
                  wording problem any more, it is the whole rollout. */}
              {!pick&&<div style={{fontSize:11,color:C.faint,marginTop:6,lineHeight:1.45}}>Pick a single property first and watch the sign-in rate before sending to everyone.</div>}
            </div>

            {state&&state!=="sending"&&state.error&&(
              <div style={{padding:"12px 14px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
                <div style={{fontSize:12,fontWeight:700,color:"#B91C1C"}}>Nothing was sent</div>
                <div style={{fontSize:11.5,color:"#B91C1C",opacity:.9,marginTop:3,lineHeight:1.45}}>{state.error}</div>
              </div>
            )}

            {state&&state!=="sending"&&!state.error&&(
              <div style={{padding:"12px 14px",borderRadius:12,background:state.failed?C.pending.bg:C.done.bg,border:`1px solid ${state.failed?C.pending.border:C.done.border}`}}>
                <div style={{fontSize:13,fontWeight:700,color:state.failed?C.pending.text:C.done.text}}>
                  {state.preview
                    ? `Sample sent to ${state.sentTo}`
                    : state.note||`${state.sent} invitation${state.sent===1?"":"s"} sent`}
                  {state.failed>0&&`, ${state.failed} failed`}
                </div>
                {state.remaining>0&&(
                  <div style={{fontSize:11.5,color:state.failed?C.pending.text:C.done.text,opacity:.9,marginTop:3,lineHeight:1.45}}>
                    {state.remaining} still to ask in this group. Send the next batch tomorrow.
                  </div>
                )}
                {(state.failures||[]).length>0&&(
                  <div style={{fontSize:11,color:C.pending.text,opacity:.9,marginTop:6,lineHeight:1.5,overflowWrap:"anywhere"}}>
                    {state.failures.map(f=>`${f.email}: ${f.error}`).join(" · ")}
                  </div>
                )}
              </div>
            )}

            {/* Deliberately above the send button: read it in your own inbox
                before 619 people read it in theirs. */}
            <button
              onClick={preview}
              disabled={state==="sending"||!data.emailReady||!data.sendingEnabled}
              style={{width:"100%",background:"#fff",color:C.primary,fontSize:13,fontWeight:700,padding:"13px",borderRadius:14,
                border:`1.5px solid ${C.border}`,fontFamily:"inherit",minHeight:44,
                cursor:(state==="sending"||!data.emailReady||!data.sendingEnabled)?"default":"pointer",opacity:(state==="sending"||!data.emailReady||!data.sendingEnabled)?.55:1}}>
              Send one to me first
            </button>

            <button
              onClick={send}
              disabled={!batch||state==="sending"||!data.emailReady||!data.sendingEnabled}
              style={{width:"100%",background:canSend?C.primary:"#E5E1D8",color:canSend?"#fff":C.faint,
                fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:"none",fontFamily:"inherit",
                cursor:canSend?"pointer":"default"}}>
              {state==="sending"?"Sending…":!data.sendingEnabled?"Sending is switched off":batch?`Send ${batch} invitation${batch===1?"":"s"}`:"Everyone here has been invited"}
            </button>

            {/* The cap is the mail provider's, not a preference. Saying so stops
                someone assuming the rollout stalled. */}
            {pending>(data.dailyCap||100)&&(
              <div style={{fontSize:11,color:C.faint,lineHeight:1.45,textAlign:"center"}}>
                {pending} to go. The email plan allows {data.dailyCap} a day, so this takes {Math.ceil(pending/data.dailyCap)} days.
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function OwnerReportScreen({onBack,role,setRole}) {
  const [props,setProps]=useState(null);
  const [error,setError]=useState("");
  const [pick,setPick]=useState("");
  const [note,setNote]=useState("");
  const [state,setState]=useState(null); // null | "sending" | {ok,...} | {error}
  const [q,setQ]=useState("");

  useEffect(()=>{
    let alive=true;
    fetch("/api/reports/owner",{cache:"no-store"}).then(r=>r.json()).then(j=>{
      if(!alive) return;
      if(j.error) setError(j.error); else setProps(j);
    }).catch(()=>alive&&setError("Couldn't load the owner list."));
    return ()=>{alive=false;};
  },[]);

  const list=(props?.properties||[]).filter(p=>
    !q.trim() || `${p.name} ${p.owners.map(o=>o.name).join(" ")}`.toLowerCase().includes(q.trim().toLowerCase())
  );
  const chosen=(props?.properties||[]).find(p=>String(p.id)===String(pick));

  const send=async()=>{
    if(!pick) return;
    setState("sending");
    try{
      const r=await fetch("/api/reports/owner",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({propertyId:pick,note:note.trim()||undefined})});
      const j=await r.json().catch(()=>({}));
      setState(r.ok?{ok:true,...j}:{error:j.error||`Couldn't send (${r.status})`});
    }catch(e){ setState({error:e.message}); }
  };

  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← Home</span>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Owner report</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:2}}>
          {props?`${props.reachable} of ${props.total} properties have an owner we can email`:"Loading owners…"}
        </div>
      </div>

      <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:14}}>
        {error&&(
          <div style={{display:"flex",gap:9,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
            <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>{error}</span>
          </div>
        )}

        {state&&state!=="sending"&&state.ok&&(
          <div style={{padding:"12px 14px",borderRadius:12,background:C.done.bg,border:`1px solid ${C.done.border}`}}>
            <div style={{fontSize:13,fontWeight:700,color:C.done.text}}>Sent for {state.property}</div>
            <div style={{fontSize:11.5,color:C.done.text,opacity:.9,marginTop:3,lineHeight:1.5,overflowWrap:"anywhere"}}>
              {(state.sentTo||[]).join(", ")}
            </div>
          </div>
        )}

        {props&&!state?.ok&&(
          <>
            <div>
              <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Property <span style={{color:C.urgent.text}}>*</span></div>
              <input value={q} onChange={e=>{setQ(e.target.value);setPick("");}} placeholder="Search a property or owner…"
                style={{width:"100%",border:`1px solid ${C.border}`,borderRadius:11,padding:"11px 13px",fontSize:13,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",boxSizing:"border-box",marginBottom:8}} />
              <select value={pick} onChange={e=>setPick(e.target.value)}
                style={{width:"100%",border:`1px solid ${pick?C.primary:C.border}`,borderRadius:11,padding:"12px",fontSize:13,fontFamily:"inherit",color:pick?C.text:C.faint,outline:"none",background:"#fff",appearance:"none"}}>
                <option value="">Select a property… ({list.length})</option>
                {list.slice(0,300).map(p=>(
                  <option key={p.id} value={p.id}>{p.name} — {p.owners.map(o=>o.name).join(", ")}</option>
                ))}
              </select>
              {chosen&&(
                <div style={{fontSize:11,color:C.faint,marginTop:6,lineHeight:1.45}}>
                  Goes to <b style={{color:C.text}}>{chosen.owners.map(o=>`${o.name} <${o.email}>`).join(", ")}</b>
                </div>
              )}
            </div>

            <div>
              <div style={{fontSize:11,fontWeight:700,textTransform:"uppercase",letterSpacing:".14em",color:C.faint,marginBottom:6}}>Add a note (optional)</div>
              <textarea value={note} onChange={e=>setNote(e.target.value)} rows={3} placeholder="Anything you want to say alongside the figures…"
                style={{width:"100%",border:`1px solid ${C.border}`,borderRadius:11,padding:"11px 13px",fontSize:13,fontFamily:"inherit",color:C.text,outline:"none",background:"#fff",resize:"none",boxSizing:"border-box"}} />
            </div>

            <div style={{fontSize:11.5,color:C.faint,lineHeight:1.5}}>
              The email contains occupancy, rent roll, open work orders and inspections on file for that property — all live figures. Nothing is estimated.
            </div>

            {state&&state!=="sending"&&state.error&&(
              <div style={{display:"flex",gap:8,alignItems:"flex-start",padding:"10px 12px",borderRadius:10,background:"#FEF2F2",border:"1px solid #FECACA"}}>
                <Icon name="warning" size={15} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
                <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>{state.error}</span>
              </div>
            )}

            <button onClick={send} disabled={!pick||state==="sending"}
              style={{width:"100%",background:pick&&state!=="sending"?C.primary:"#E5E1D8",color:pick&&state!=="sending"?"#fff":C.faint,fontSize:14,fontWeight:700,padding:"14px",borderRadius:14,border:"none",cursor:pick&&state!=="sending"?"pointer":"default",fontFamily:"inherit"}}>
              {state==="sending"?"Sending…":"Send the report"}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ── AVAILABLE RENTALS ─────────────────────────────────────────────────────────
// The same homes, photos and Apply links as the office's own rentals page. Both
// are fed by Buildium's listings, so whatever the office advertises shows here.
const RENTALS_URL = "https://flemingrealty.net/rentals/";
const SHOWING_URL = "https://flemingrealty.net/request-a-showing/";

const rentalPlace = (v) => [v.unit?`Unit ${v.unit}`:null, v.location].filter(Boolean).join(" · ");
const rentalFacts = (v) => [v.beds, v.baths, v.size?`${v.size.toLocaleString("en-US")} sq ft`:null].filter(Boolean);
// Only a date still to come is news. The office leaves old ones in place.
const rentalFrom = (v) => {
  const d=String(v.availableDate||"").slice(0,10);
  return d>officeDate() ? `Available ${fmtDate(d)}` : "Available now";
};
// Their text ends with "To apply: <link>" and "To schedule a showing: <link>".
// The buttons underneath do that, and a bare link in here can't be tapped.
const rentalText = (s) => String(s||"").split(/\r?\n/)
  .filter(l=>!/\b(apply|showing)\b.*https?:\/\//i.test(l)).join("\n").replace(/\n{3,}/g,"\n\n").trim();

// Shrunk on the way through, because the originals are up to 5 MB each. If that
// step fails, the original still shows; if that fails too, the plain tile does.
function RentalPhoto({src,alt,fit="cover",eager=false}) {
  const [tries,setTries]=useState(0);
  if(!src||tries>1) return (
    <div style={{width:"100%",height:"100%",display:"flex",alignItems:"center",justifyContent:"center",background:`linear-gradient(135deg,${C.primary},#2C4A5E)`}}>
      <Icon name="house" size={34} style={{color:"rgba(255,255,255,.3)"}} />
    </div>
  );
  return (
    // eslint-disable-next-line @next/next/no-img-element -- already goes through the optimizer, with a fallback
    <img src={tries===0?`/_next/image?url=${encodeURIComponent(src)}&w=828&q=70`:src} alt={alt} loading={eager?"eager":"lazy"} decoding="async" draggable={false}
      onError={()=>setTries(t=>t+1)} style={{width:"100%",height:"100%",objectFit:fit,display:"block"}} />
  );
}

function RentalGallery({photos,title}) {
  const ref=useRef(null);
  const [at,setAt]=useState(0);
  const go=(d)=>{ const el=ref.current; if(el) el.scrollTo({left:(at+d)*el.clientWidth,behavior:"smooth"}); };
  const arrow=(d,label)=>(
    <button onClick={()=>go(d)} aria-label={label} style={{position:"absolute",top:"50%",[d<0?"left":"right"]:8,transform:"translateY(-50%)",width:44,height:44,borderRadius:22,border:"none",background:"rgba(13,27,51,.55)",color:"#fff",display:"flex",alignItems:"center",justifyContent:"center",cursor:"pointer"}}>
      <Icon name="caretRight" size={18} style={{transform:d<0?"rotate(180deg)":"none"}} />
    </button>
  );
  return (
    <div style={{position:"relative",height:272,background:C.primary,flexShrink:0}}>
      <div ref={ref} onScroll={e=>setAt(Math.round(e.currentTarget.scrollLeft/Math.max(1,e.currentTarget.clientWidth)))}
        style={{display:"flex",height:"100%",overflowX:"auto",overflowY:"hidden",scrollSnapType:"x mandatory",scrollbarWidth:"none",WebkitOverflowScrolling:"touch"}}>
        {(photos.length?photos:[null]).map((p,i)=>(
          <div key={p||"none"} style={{flex:"0 0 100%",width:"100%",height:"100%",scrollSnapAlign:"start",scrollSnapStop:"always"}}>
            <RentalPhoto src={p} alt={`${title}, photo ${i+1} of ${photos.length}`} fit="contain" eager={i===0} />
          </div>
        ))}
      </div>
      {photos.length>1&&<>
        {at>0&&arrow(-1,"Previous photo")}
        {at<photos.length-1&&arrow(1,"Next photo")}
        <div style={{position:"absolute",right:12,bottom:12,background:"rgba(13,27,51,.72)",color:"#fff",fontSize:11.5,fontWeight:700,padding:"4px 10px",borderRadius:20}}>{at+1} of {photos.length}</div>
      </>}
    </div>
  );
}

function RentalDetail({v,onBack}) {
  const text=rentalText(v.description);
  const linkBtn={boxSizing:"border-box",display:"flex",alignItems:"center",justifyContent:"center",textDecoration:"none"};
  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <MsgBar top back="Rentals" onBack={onBack} />
      <RentalGallery photos={v.photos} title={v.title} />
      <div style={{padding:"16px 18px 24px"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:12}}>
          <div style={{minWidth:0}}>
            <div style={{fontSize:20,fontWeight:600,color:C.text,fontFamily:C.display,lineHeight:1.25}}>{v.title}</div>
            <div style={{fontSize:12.5,color:C.faint,marginTop:3}}>{rentalPlace(v)}</div>
          </div>
          {v.rent&&<div style={{textAlign:"right",flexShrink:0}}>
            <div style={{fontSize:20,fontWeight:700,color:C.text,fontFamily:C.display}}>${v.rent.toLocaleString("en-US")}</div>
            <div style={{fontSize:11,color:C.faint}}>per month</div>
          </div>}
        </div>
        <div style={{display:"flex",flexWrap:"wrap",gap:7,marginTop:13}}>
          {[...rentalFacts(v),rentalFrom(v)].map(f=>(
            <span key={f} style={{fontSize:12,fontWeight:600,color:C.text,background:C.sunken,border:`1px solid ${C.border}`,borderRadius:20,padding:"6px 12px"}}>{f}</span>
          ))}
        </div>
        <div style={{display:"flex",flexDirection:"column",gap:9,marginTop:16}}>
          {v.applyUrl&&<a href={v.applyUrl} target="_blank" rel="noopener noreferrer" style={{...primaryBtn(),...linkBtn}}>Apply now</a>}
          <a href={SHOWING_URL} target="_blank" rel="noopener noreferrer" style={{...plainBtn,...linkBtn}}>Request a showing</a>
        </div>
        {text&&<div style={{fontSize:13.5,color:C.body,lineHeight:1.6,marginTop:18,whiteSpace:"pre-line",overflowWrap:"anywhere"}}>{text}</div>}
        {v.features.length>0&&<>
          <div style={{fontSize:13.5,fontWeight:700,color:C.text,margin:"20px 0 9px"}}>Features</div>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:"7px 12px"}}>
            {v.features.map(f=>(
              <div key={f} style={{display:"flex",gap:7,alignItems:"flex-start",fontSize:12.5,color:C.body,lineHeight:1.4}}>
                <Icon name="check" size={14} style={{color:C.goldDeep,marginTop:2,flexShrink:0}} />{f}
              </div>
            ))}
          </div>
        </>}
        <div style={{fontSize:11.5,color:C.faint,marginTop:20,lineHeight:1.5}}>Questions about this home? <CallOffice label="Call the office" />.</div>
      </div>
    </div>
  );
}

function AvailableScreen({onBack,backRef,role,setRole}) {
  const [list,setList]=useState(null);
  const [error,setError]=useState("");
  const [open,setOpen]=useState(null);

  useEffect(()=>{
    let alive=true;
    fetch("/api/buildium/vacancies",{cache:"no-store"}).then(r=>r.json()).then(j=>{
      if(!alive) return;
      if(j.error) setError("The rentals couldn't be loaded just now."); else setList(j.vacancies||[]);
    }).catch(()=>alive&&setError("The rentals couldn't be loaded just now."));
    return ()=>{alive=false;};
  },[]);
  // Android's Back button closes an open home before it leaves the list.
  useEffect(()=>{
    if(!backRef) return;
    backRef.current=open?()=>setOpen(null):null;
    return ()=>{ backRef.current=null; };
  },[open,backRef]);

  if(open) return <RentalDetail v={open} onBack={()=>setOpen(null)} />;

  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← Home</span>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Available rentals</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:2}}>
          {list?`${list.length} ${list.length===1?"home":"homes"} for rent right now`:error?"":"Loading…"}
        </div>
      </div>

      <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:12}}>
        {error&&(
          <div style={{display:"flex",gap:9,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
            <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>{error} You can still see them on the website below.</span>
          </div>
        )}
        {list&&list.length===0&&(
          <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"20px",textAlign:"center"}}>
            <div style={{fontSize:13,fontWeight:600,color:C.text,marginBottom:4}}>Nothing for rent right now</div>
            <div style={{fontSize:11.5,color:C.faint,lineHeight:1.5}}><CallOffice label="Call the office" /> to ask what is coming up.</div>
          </div>
        )}
        {(list||[]).map((v,i)=>(
          <button key={v.id} onClick={()=>setOpen(v)} className="fl-rise fl-card" style={{...rowBtn,display:"block",padding:0,overflow:"hidden"}}>
            <div style={{height:178,position:"relative",background:C.primary}}>
              <RentalPhoto src={v.photos[0]} alt={v.title} eager={i<2} />
              {v.photos.length>1&&<div style={{position:"absolute",right:10,bottom:10,background:"rgba(13,27,51,.72)",color:"#fff",fontSize:11,fontWeight:700,padding:"4px 10px",borderRadius:20}}>{v.photos.length} photos</div>}
            </div>
            <div style={{padding:"13px 15px 14px"}}>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10}}>
                <div style={{minWidth:0}}>
                  <div style={{fontSize:14.5,fontWeight:700,color:C.text,lineHeight:1.3}}>{v.title}</div>
                  <div style={{fontSize:12,color:C.faint,marginTop:2}}>{rentalPlace(v)}</div>
                </div>
                {v.rent&&<div style={{textAlign:"right",flexShrink:0}}>
                  <div style={{fontSize:16,fontWeight:700,color:C.text,fontFamily:C.display}}>${v.rent.toLocaleString("en-US")}</div>
                  <div style={{fontSize:10.5,color:C.faint}}>per month</div>
                </div>}
              </div>
              <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",gap:8,marginTop:9}}>
                <div style={{fontSize:12,color:C.body}}>{[...rentalFacts(v),rentalFrom(v)].join(" · ")}</div>
                <Icon name="caretRight" size={16} style={{color:C.faint,flexShrink:0}} />
              </div>
            </div>
          </button>
        ))}
        {(list||error)&&(
          <a href={RENTALS_URL} target="_blank" rel="noopener noreferrer" style={{...plainBtn,boxSizing:"border-box",display:"flex",alignItems:"center",justifyContent:"center",textDecoration:"none"}}>Open the rentals page on flemingrealty.net</a>
        )}
      </div>
    </div>
  );
}


// ── LEASE RENEWALS ────────────────────────────────────────────────────────────
// Every lease coming up for renewal, when its offer was emailed, and where it
// stands. Read only: offers are still sent from Buildium.
const RENEWAL_GROUPS = {
  needs:   {chip:"Needs an offer",   tag:"No offer yet",    tone:C.pending,   note:"These leases end soon and Buildium says no offer has been sent."},
  waiting: {chip:"Waiting",          tag:"Waiting",         tone:C.scheduled, note:"The offer is out and the tenant hasn't finished answering."},
  review:  {chip:"Needs review",     tag:"Needs review",    tone:C.review,    note:"Buildium is waiting for someone in the office to look at these."},
  accepted:{chip:"Accepted",         tag:"Accepted",        tone:C.done,      note:"The tenant said yes. The lease still shows its old end date."},
  declined:{chip:"Declined",         tag:"Declined",        tone:C.urgent,    note:"The offer was turned down."},
  check:   {chip:"Check status",     tag:"Check status",    tone:C.pending,   note:"Buildium still shows an open offer, but the lease already runs well past the usual renewal window. Most likely it was renewed and the status was never updated."},
  renewed: {chip:"Renewed",          tag:"Renewed",         tone:C.done,      note:"Renewed in the last six months, or accepted with the new end date already in."},
  later:   {chip:"Not due yet",      tag:"Not due yet",     tone:{bg:C.sunken,text:C.muted,border:C.border}, note:"Nothing to do on these yet. Leases with no end date are here too."},
};
const plural = (n,one,many=one+"s") => `${n} ${n===1?one:many}`;
const daysApart = (from,to) => Math.round((Date.parse(to)-Date.parse(from))/864e5);
const leaseEndText = (r) => r.daysLeft==null ? "No end date"
  : r.daysLeft<0 ? `Ended ${plural(-r.daysLeft,"day")} ago` : r.daysLeft===0 ? "Ends today" : `Ends in ${plural(r.daysLeft,"day")}`;
const renewalPlace = (r) => [r.property,r.unit&&!r.property.endsWith(r.unit)?`Unit ${r.unit}`:""].filter(Boolean).join(" · ");
const renewalNames = (r) => r.tenants.map(t=>t.name).filter(Boolean).join(", ")||"No tenant name";

const RenewalTag = ({group}) => {
  const g=RENEWAL_GROUPS[group];
  return <span style={{fontSize:10.5,fontWeight:700,padding:"3px 9px",borderRadius:20,background:g.tone.bg,color:g.tone.text,border:`1px solid ${g.tone.border}`,whiteSpace:"nowrap",flexShrink:0}}>{g.tag}</span>;
};

// When the offer went out, in words. `reading` is true while older emails are
// still being checked, when "no email found" would be a guess.
function offerText(r,reading) {
  if(r.offerSent) return `${["renewed","later"].includes(r.group)?"Last offer":"Offer"} sent ${fmtDate(r.offerSent)}`;
  if(["needs","later"].includes(r.group)) return "No offer sent yet";
  return reading?"Looking for the offer email…":"No offer email found";
}

// The counts, on the office home screen.
let lastRenewalCounts = null;
function RenewalsCard({onOpen}) {
  const [counts,setCounts]=useState(lastRenewalCounts);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{
    let alive=true;
    fetch("/api/buildium/renewals?summary=1",{cache:"no-store"}).then(r=>r.json()).then(j=>{
      if(!alive) return;
      if(j.counts){ lastRenewalCounts=j.counts; setCounts(j.counts); setFailed(false); } else setFailed(true);
    }).catch(()=>alive&&setFailed(true));
    return ()=>{alive=false;};
  },[]);
  return (
    <button onClick={()=>onOpen()} style={{margin:"12px 16px 0",background:"#fff",borderRadius:18,padding:16,border:`1px solid ${C.border}`,boxShadow:C.shadowSm,textAlign:"left",fontFamily:"inherit",color:C.text,cursor:"pointer",flexShrink:0}}>
      <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:10}}>
        <span style={{fontSize:15,fontWeight:700,letterSpacing:"-.01em"}}>Lease renewals</span>
        <span style={{fontSize:12,color:C.primary,fontWeight:600}}>See all →</span>
      </div>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
        {[["needs","Need an offer"],["waiting","Waiting"],["review","Need review"]].map(([k,label])=>{
          const t=RENEWAL_GROUPS[k].tone;
          return (
            <div key={k} style={{textAlign:"center",padding:"8px 6px",borderRadius:10,background:t.bg,border:`1px solid ${t.border}`}}>
              <div style={{fontSize:26,fontWeight:600,color:t.text,lineHeight:1,fontFamily:C.display}}>{counts?counts[k]:"…"}</div>
              <div style={{fontSize:10,fontWeight:600,color:t.text,marginTop:2}}>{label}</div>
            </div>
          );
        })}
      </div>
      {(failed&&!counts)?<div style={{fontSize:11.5,color:C.faint,marginTop:9}}>Couldn't load the counts just now. Tap to try again.</div>
        :counts?.needsSoon>0&&<div style={{fontSize:11.5,color:C.body,marginTop:9}}>{plural(counts.needsSoon,"lease ends","leases end")} within 60 days with no offer sent.</div>}
    </button>
  );
}

function RenewalDetail({r,reading,onBack}) {
  const ended=r.daysLeft!=null&&r.daysLeft<0;
  const facts=[
    [ended?"Lease ended":"Lease ends",r.ends?`${fmtDate(r.ends)} (${leaseEndText(r).toLowerCase()})`:"No end date"],
    [["renewed","later"].includes(r.group)?"Last offer sent":"Offer sent",r.offerSent?`${fmtDate(r.offerSent)}${r.ends&&r.offerSent<r.ends&&["waiting","review","accepted","declined","needs"].includes(r.group)?`, ${plural(daysApart(r.offerSent,r.ends),"day")} before the lease ${ended?"ended":"ends"}`:""}`:offerText(r,reading)],
    ["Rent now",r.rent?`${money(r.rent)} a month`:"Not in Buildium"],
    ["Lease began",r.starts?fmtDate(r.starts):"Not in Buildium"],
    // Buildium keeps a lease active after its end date, so some of these are over.
    ...(!ended?[["If nobody renews",!r.ends?"Already has no end date":r.rollsOver?"Goes month to month":"The lease ends on that date"]]
      :r.rollsOver?[["Now","It went month to month"]]:[]),
    ...(r.renewedOn?[["Renewed on",fmtDate(r.renewedOn)]]:[]),
  ];
  const what={offer:"Renewal offer",followup:"Follow-up",increase:"Rent increase notice"};
  const head={fontSize:13.5,fontWeight:700,color:C.text,marginBottom:8};
  const box={background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"14px 15px"};
  const line=(i)=>({display:"flex",justifyContent:"space-between",gap:14,fontSize:12.5,padding:"8px 0",borderTop:i?`1px solid ${C.border}`:"none"});
  return (
    <div style={{flex:1,overflowY:"auto"}}>
      <div className="fl-safe-top" style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <button className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",background:"none",border:"none",fontFamily:"inherit",marginBottom:6}}>← Lease renewals</button>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10}}>
          <div style={{minWidth:0}}>
            <div style={{fontSize:20,fontWeight:600,color:C.text,fontFamily:C.display,lineHeight:1.2}}>{renewalNames(r)}</div>
            <div style={{fontSize:12,color:C.faint,marginTop:3}}>{renewalPlace(r)}</div>
          </div>
          <RenewalTag group={r.group} />
        </div>
      </div>
      <div style={{padding:"14px 16px 24px",display:"flex",flexDirection:"column",gap:12}}>
        <div style={{fontSize:12,color:C.body,lineHeight:1.5}}>{RENEWAL_GROUPS[r.group].note}{r.group==="needs"&&r.offerSent?` But an offer email went out ${fmtDate(r.offerSent)}, so check it in Buildium.`:""}</div>
        <div style={box}>
          {facts.map(([k,v],i)=>(
            <div key={k} style={line(i)}><span style={{color:C.faint,flexShrink:0}}>{k}</span><span style={{color:C.text,fontWeight:600,textAlign:"right"}}>{v}</span></div>
          ))}
        </div>
        <div style={box}>
          <div style={head}>Emails sent</div>
          {r.emails.map((e,i)=>(
            <div key={i} style={line(i)}><span style={{color:C.text}}>{what[e.kind]}{e.by&&<span style={{color:C.faint}}> from {e.by}</span>}</span><span style={{color:C.text,fontWeight:600,flexShrink:0}}>{fmtDate(e.date)}</span></div>
          ))}
          {!r.emails.length&&<div style={{fontSize:12,color:C.faint,lineHeight:1.5}}>{reading?"Still checking the office's sent email…":"None found in the last year of email sent from Buildium."}</div>}
        </div>
        {r.history.length>0&&(
          <div style={box}>
            <div style={head}>Lease terms and rent</div>
            {r.history.map((t,i)=>{
              const before=r.history[i+1];
              const change=t.rent&&before?.rent?t.rent-before.rent:0;
              return (
                <div key={i} style={line(i)}>
                  <span style={{color:C.text}}>{fmtDate(t.from)} to {t.to?fmtDate(t.to):"no end date"}</span>
                  <span style={{color:C.text,fontWeight:600,textAlign:"right",flexShrink:0}}>{t.rent?money(t.rent):""}{change!==0&&<span style={{display:"block",fontSize:11,fontWeight:500,color:C.faint}}>{change>0?"up":"down"} {money(Math.abs(change))}</span>}</span>
                </div>
              );
            })}
          </div>
        )}
        <div style={box}>
          <div style={head}>Contact</div>
          {r.tenants.map((t,i)=>(
            <div key={i} style={{padding:"8px 0",borderTop:i?`1px solid ${C.border}`:"none",fontSize:12.5}}>
              <div style={{color:C.text,fontWeight:600}}>{t.name}</div>
              <div style={{display:"flex",flexWrap:"wrap",columnGap:16}}>
                {t.phone&&<a className="fl-tap" href={`tel:${t.phone.replace(/[^\d+]/g,"")}`} style={{color:C.primary,fontWeight:600}}>{t.phone}</a>}
                {t.email&&<a className="fl-tap" href={`mailto:${t.email}`} style={{color:C.primary,fontWeight:600,wordBreak:"break-all"}}>{t.email}</a>}
                {!t.phone&&!t.email&&<span style={{color:C.faint,paddingTop:4}}>No phone or email in Buildium</span>}
              </div>
            </div>
          ))}
          {!r.tenants.length&&<div style={{fontSize:12,color:C.faint}}>No tenant listed on this lease.</div>}
        </div>
        <div style={{fontSize:11.5,color:C.faint,lineHeight:1.5}}>The new rent that was offered isn't shown because Buildium doesn't share it with other apps.</div>
      </div>
    </div>
  );
}

function RenewalsScreen({onBack,backRef,role,setRole}) {
  const [data,setData]=useState(null);
  const [error,setError]=useState("");
  const [group,setGroup]=useState(null);
  const [find,setFind]=useState("");
  const [openId,setOpenId]=useState(null);
  const listRef=useRef(null);
  const scrollAt=useRef(0);

  // The leases arrive first, then the dates. Finding who each offer email went to
  // takes a couple of minutes the very first time, so this keeps asking while
  // there are more to read, newest first, and stops if a round gets nowhere.
  useEffect(()=>{
    let alive=true;
    (async()=>{
      const ask=(q="")=>fetch(`/api/buildium/renewals${q}`,{cache:"no-store"}).then(r=>r.json()).catch(()=>({}));
      const first=await ask("?quick=1");
      if(!alive) return;
      if(!first.renewals){ setError(first.error||"The renewals couldn't be loaded just now."); return; }
      setData({...first,quick:true});
      let left=Infinity;
      for(;;){
        const j=await ask();
        if(!alive) return;
        if(!j.renewals){ setData(d=>({...d,quick:false,stopped:true})); return; }
        const stuck=j.pending>=left;
        setData({...j,stopped:stuck&&j.pending>0});
        lastRenewalCounts=j.counts;
        if(!j.pending||stuck) return;
        left=j.pending;
      }
    })();
    return ()=>{alive=false;};
  },[]);

  const open=data?.renewals.find(r=>r.id===openId);
  // Android's Back button closes an open lease before it leaves the list.
  useEffect(()=>{
    if(!backRef) return;
    backRef.current=openId?()=>setOpenId(null):null;
    return ()=>{ backRef.current=null; };
  },[openId,backRef]);
  // Coming back from a lease returns to the same place in the list.
  useEffect(()=>{ if(!openId&&listRef.current) listRef.current.scrollTop=scrollAt.current; },[openId]);

  const reading=Boolean(data&&!data.stopped&&(data.quick||data.pending));
  if(open) return <RenewalDetail r={open} reading={reading} onBack={()=>setOpenId(null)} />;

  const rows=data?.renewals||[];
  const count=(g)=>rows.filter(r=>r.group===g).length;
  const groups=Object.keys(RENEWAL_GROUPS).filter(g=>count(g)>0);
  const shown=groups.includes(group)?group:groups[0];
  const q=find.trim().toLowerCase();
  // A search looks through every lease, not only the group on screen.
  const list=q?rows.filter(r=>`${renewalNames(r)} ${renewalPlace(r)}`.toLowerCase().includes(q)):rows.filter(r=>r.group===shown);

  return (
    <div ref={listRef} style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 14px",borderBottom:`1px solid ${C.border}`,flexShrink:0}}>
        <button className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",background:"none",border:"none",fontFamily:"inherit",marginBottom:6}}>← Home</button>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Lease renewals</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:2}}>
          {!data?(error?"":"Loading the leases from Buildium…"):reading?`Finding when offers were sent${data.quick?"…":`: ${data.total-data.pending} of ${data.total} emails checked`}`:`${plural(rows.length,"current lease")}, straight from Buildium`}
        </div>
        {data&&(
          <input value={find} onChange={e=>setFind(e.target.value)} placeholder="Find a tenant or address" aria-label="Find a tenant or address" style={{width:"100%",boxSizing:"border-box",marginTop:12,minHeight:44,padding:"10px 13px",borderRadius:12,border:`1.5px solid ${C.border}`,background:C.sunken,fontSize:16,fontFamily:"inherit",color:C.text,outline:"none"}} />
        )}
      </div>

      <div style={{padding:"12px 0 20px",display:"flex",flexDirection:"column",gap:10}}>
        {error&&(
          <div style={{margin:"0 16px",display:"flex",gap:9,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
            <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>{error}</span>
          </div>
        )}
        {data?.stopped&&(
          <div style={{margin:"0 16px",fontSize:11.5,color:C.pending.text,lineHeight:1.5}}>{data.pending?`${plural(data.pending,"email")} couldn't be checked just now`:"The office's sent email couldn't be checked just now"}, so some sent dates may be missing. Open this again in a few minutes.</div>
        )}
        {data&&!q&&(
          <>
            <div style={{display:"flex",gap:7,overflowX:"auto",padding:"0 16px",flexShrink:0}}>
              {groups.map(g=>{
                const on=g===shown;
                return <button key={g} aria-pressed={on} onClick={()=>setGroup(g)} style={{minHeight:40,padding:"8px 13px",borderRadius:20,whiteSpace:"nowrap",flexShrink:0,fontFamily:"inherit",fontSize:12.5,fontWeight:600,cursor:"pointer",background:on?C.primary:"#fff",color:on?"#fff":C.text,border:`1px solid ${on?C.primary:C.border}`}}>{RENEWAL_GROUPS[g].chip} {count(g)}</button>;
              })}
            </div>
            {shown&&<div style={{padding:"0 16px",fontSize:12,color:C.body,lineHeight:1.5}}>{RENEWAL_GROUPS[shown].note}</div>}
          </>
        )}
        <div style={{padding:"0 16px",display:"flex",flexDirection:"column",gap:10}}>
          {data&&list.length===0&&<div style={{fontSize:12.5,color:C.faint,padding:"12px 0"}}>{q?"No lease matches that name or address.":"No leases to show."}</div>}
          {list.map(r=>{
            const last=r.emails[0];
            return (
              <button key={r.id} className="fl-card" onClick={()=>{ scrollAt.current=listRef.current?.scrollTop||0; setOpenId(r.id); }} style={{...rowBtn,display:"block"}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start",gap:10}}>
                  <div style={{minWidth:0}}>
                    <div style={{fontSize:14,fontWeight:700,color:C.text,lineHeight:1.3}}>{renewalNames(r)}</div>
                    <div style={{fontSize:12,color:C.faint,marginTop:2}}>{renewalPlace(r)}</div>
                  </div>
                  {q&&<RenewalTag group={r.group} />}
                </div>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-end",gap:10,marginTop:9,fontSize:12,lineHeight:1.5}}>
                  <div style={{color:C.body}}>
                    <div style={{fontWeight:600,color:r.group==="needs"&&r.daysLeft<=60?C.urgent.text:C.text}}>{leaseEndText(r)}{r.ends&&<span style={{fontWeight:400,color:C.faint}}> · {fmtDate(r.ends)}</span>}</div>
                    <div>{offerText(r,reading)}{last&&last.kind==="followup"&&r.offerSent&&last.date>r.offerSent?`, last follow-up ${fmtDate(last.date)}`:""}</div>
                  </div>
                  {r.rent&&<div style={{textAlign:"right",flexShrink:0,fontWeight:600,color:C.text}}>${r.rent.toLocaleString("en-US")}<span style={{fontWeight:400,color:C.faint}}>/mo</span></div>}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}


// ── MAP ───────────────────────────────────────────────────────────────────────
// Where the open work is.
//
// Pinning all 306 properties would be an unreadable smear and 306 geocodes, so
// this places the ones with open jobs, busiest first. Red means something urgent
// is outstanding there. Anything Google cannot match to an actual building is
// listed as unplaced rather than pinned approximately.
function MapScreen({onBack,role,setRole}) {
  const [data,setData]=useState(null);
  const [error,setError]=useState("");
  const [imgFailed,setImgFailed]=useState(false);

  useEffect(()=>{
    let alive=true;
    fetch("/api/buildium/map",{cache:"no-store"}).then(r=>r.json()).then(j=>{
      if(!alive) return;
      if(j.error) setError(j.error); else setData(j);
    }).catch(()=>alive&&setError("Couldn't build the map."));
    return ()=>{alive=false;};
  },[]);

  return (
    <div style={{flex:1,overflowY:"auto",display:"flex",flexDirection:"column"}}>
      <AppHeader role={role} setRole={setRole} />
      <div style={{background:"#fff",padding:"14px 20px 16px",borderBottom:`1px solid ${C.border}`}}>
        <span className="fl-tap" onClick={onBack} style={{fontSize:13,color:C.primary,fontWeight:600,cursor:"pointer",display:"block",marginBottom:8}}>← Home</span>
        <div style={{fontSize:20,fontWeight:600,letterSpacing:"-.005em",color:C.text,fontFamily:C.display}}>Where the work is</div>
        <div style={{fontSize:11.5,color:C.faint,marginTop:2}}>
          {data
            ? `${data.points.length} placed${data.consideredWithOpenWork>data.capped?` · busiest ${data.capped} of ${data.consideredWithOpenWork} with open work`:""}`
            : "Locating properties…"}
        </div>
      </div>

      <div style={{padding:"14px 16px 20px",display:"flex",flexDirection:"column",gap:12}}>
        {error&&(
          <div style={{display:"flex",gap:9,alignItems:"flex-start",padding:"11px 13px",borderRadius:12,background:"#FEF2F2",border:"1px solid #FECACA"}}>
            <Icon name="warning" size={16} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <span style={{fontSize:11.5,color:"#B91C1C",lineHeight:1.45}}>{error}</span>
          </div>
        )}

        {data&&data.points.length>0&&!imgFailed&&(
          <div style={{borderRadius:16,overflow:"hidden",border:`1px solid ${C.border}`,boxShadow:"0 1px 2px rgba(16,24,40,0.04), 0 2px 8px rgba(16,24,40,0.04)",background:C.sunken}}>
            {/* Proxied so the Google key stays on the server. */}
            <img src="/api/buildium/map/image?w=640&h=420" alt="Properties with open work orders"
              onError={()=>setImgFailed(true)}
              style={{display:"block",width:"100%",height:"auto"}} />
          </div>
        )}
        {imgFailed&&(
          <div style={{padding:"12px 14px",borderRadius:12,background:C.pending.bg,border:`1px solid ${C.pending.border}`,fontSize:11.5,color:C.pending.text,lineHeight:1.5}}>
            The map image couldn&apos;t load, but the list below is still accurate.
          </div>
        )}

        {data&&data.points.length>0&&(
          <div style={{display:"flex",gap:14,alignItems:"center",fontSize:11,color:C.faint,padding:"0 2px"}}>
            <span style={{display:"flex",alignItems:"center",gap:5}}><span style={{width:9,height:9,borderRadius:"50%",background:"#B91C1C"}} />Something urgent</span>
            <span style={{display:"flex",alignItems:"center",gap:5}}><span style={{width:9,height:9,borderRadius:"50%",background:C.primary}} />Open work</span>
          </div>
        )}

        {(data?.points||[]).map(p=>(
          <a key={p.id} href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name)}%20${p.lat},${p.lng}`}
             target="_blank" rel="noopener noreferrer"
             style={{textDecoration:"none",background:"#fff",borderRadius:14,border:`1px solid ${C.border}`,padding:"11px 13px",display:"flex",alignItems:"center",gap:11,boxShadow:"0 1px 2px rgba(16,24,40,0.04)"}}>
            <span style={{width:9,height:9,borderRadius:"50%",background:p.urgentOrders>0?"#B91C1C":C.primary,flexShrink:0}} />
            <span style={{flex:1,minWidth:0}}>
              <span style={{display:"block",fontSize:13,fontWeight:700,color:C.text}}>{p.name}</span>
              <span style={{display:"block",fontSize:11.5,color:C.faint,marginTop:1}}>
                {p.openOrders} open{p.urgentOrders>0?` · ${p.urgentOrders} urgent`:""}
              </span>
            </span>
            <Icon name="caretRight" size={16} style={{color:C.faint}} />
          </a>
        ))}

        {data&&data.unplaced.length>0&&(
          <div style={{padding:"11px 13px",borderRadius:12,background:C.sunken,border:`1px solid ${C.border}`}}>
            <div style={{fontSize:11,fontWeight:700,letterSpacing:".1em",textTransform:"uppercase",color:C.faint,marginBottom:5}}>Couldn&apos;t be placed exactly</div>
            <div style={{fontSize:11.5,color:C.muted,lineHeight:1.55}}>
              {data.unplaced.join(" · ")}
            </div>
            <div style={{fontSize:11,color:C.faint,marginTop:6,lineHeight:1.45}}>
              These are left off rather than pinned to a best guess — a marker on the wrong building is worse than none.
            </div>
          </div>
        )}

        {data&&data.points.length===0&&!error&&(
          <div style={{background:"#fff",border:`1px solid ${C.border}`,borderRadius:16,padding:"20px",textAlign:"center"}}>
            <div style={{fontSize:13,fontWeight:600,color:C.text,marginBottom:4}}>Nothing to show</div>
            <div style={{fontSize:11.5,color:C.faint,lineHeight:1.5}}>No property currently has open work that could be placed on a map.</div>
          </div>
        )}
      </div>
    </div>
  );
}


// ── ROOT ──────────────────────────────────────────────────────────────────────
export default function PhoneApp({ initial, api, onSignOut, onAccountDeleted, onViewAs, canViewAs = true, onReload }) {
  const me = initial.me;
  const role = me.role;
  const [screen,setScreen]            = useState("home");
  const [selectedOrder,setSelectedOrder] = useState(null);
  const [orders,setOrders]            = useState(initial.orders || []);
  const [assigningOrder,setAssigningOrder] = useState(null);
  const [templates,setTemplates]      = useState(initial.templates || []);
  const [inspections,setInspections]  = useState(initial.inspections || []);
  // Surfaced when a write is rejected after the UI has already moved on. Text,
  // or {title,text} when only part of it was lost.
  const [notice,setNotice]            = useState("");
  // Bumped after a new profile picture is saved, so every <Avatar> re-requests
  // instead of showing the browser's cached copy of the old one.
  const [avatarVersion,setAvatarVersion] = useState(0);
  // Which conversations this person has already opened. Kept on the device
  // rather than in a table: "have I read this" is per-device by nature, and it
  // avoids a migration for something this small.
  const [seen,setSeen]                = useState([]);
  const SEEN_KEY = `fl_seen_threads_${me?.id || "anon"}`;
  useEffect(()=>{
    try { const raw = window.localStorage.getItem(SEEN_KEY); if (raw) setSeen(JSON.parse(raw) || []); } catch {}
  },[SEEN_KEY]);
  const markSeen = (id) => setSeen(prev => {
    if (prev.includes(id)) return prev;
    const next = [...prev, id];
    try { window.localStorage.setItem(SEEN_KEY, JSON.stringify(next.slice(-500))); } catch {}
    return next;
  });
  useEffect(()=>{ if(!notice) return; const t=setTimeout(()=>setNotice(""),7000); return ()=>clearTimeout(t); },[notice]);

  // Unread chats, for the number on the Messages tab. Asked for while the app is
  // on screen, wherever in it the person is.
  const [unread,setUnread] = useState(0);
  usePolling(()=>{ msgFetch("?count=1").then(j=>setUnread(j.unread||0)).catch(()=>{}); }, 45000);
  // A chat to open on the Messages screen, asked for from somewhere else.
  const [chatTarget,setChatTarget] = useState(null);
  const chatBack = useRef(null);
  const rentalBack = useRef(null);
  const renewalBack = useRef(null);
  const openChat = useCallback((t)=>{ setChatTarget(t); setScreen("messages"); },[]);
  const chatOpened = useCallback(()=>setChatTarget(null),[]);
  useEffect(()=>{
    attachNativePushHandlers();
    // A notification or an email opens /app?chat=<id>.
    const id=new URLSearchParams(window.location.search).get("chat");
    if(id){ openChat({conversation:id}); window.history.replaceState(null,"","/app"); }
  },[openChat]);

  // How the orders list was left, so opening a job doesn't lose it.
  const [orderFilter,setOrderFilter] = useState("all");
  const [orderSearch,setOrderSearch] = useState("");
  const orderScroll = useRef(0);
  const [orderList,setOrderList] = useState(0);   // raised to open the list afresh, at the top
  // A half-filled inspection, kept until it is submitted.
  const inspectionDraft = useRef({});
  const [inspectionForm,setInspectionForm] = useState(0);   // raised to show answers that were put back
  // Reports that didn't save after their form was left. Each waits for the form to
  // be free, so one can't replace another. A form that was only opened gives way.
  const unsavedReports = useRef([]);
  const putBackReport = () => {
    const now = inspectionDraft.current;
    if (!unsavedReports.current.length || now.busy || [now.checks,now.notes,now.photos].some(x=>Object.keys(x||{}).length)) return;
    inspectionDraft.current = unsavedReports.current.shift();
    if (now.reportId) setInspectionForm(n=>n+1);
  };
  useEffect(putBackReport,[screen]);
  // The screen a job, a new order or an inspection was opened from: where Back goes.
  const [from,setFrom] = useState("orders");
  const openFrom = (s) => { setFrom(screen); setScreen(s); };
  const goBack   = () => setScreen(from);
  const backLabel = {home:"Home",inspections:"Inspections"}[from]||"Orders";

  const handleOrder  = (o) => { setSelectedOrder(o); openFrom("detail"); };
  const handleAssign = (o) => { setAssigningOrder(o); setScreen("assign"); };
  const handleNav    = (s) => {
    if (s==="neworder") setFrom(screen);
    if (s==="orders") { setOrderFilter("all"); setOrderSearch(""); orderScroll.current=0; setOrderList(n=>n+1); }
    setScreen(s); setSelectedOrder(null); setAssigningOrder(null);
  };
  const handleSignOut= async () => {
    const res = await onSignOut();
    if (res?.error) setNotice({title:"You're still signed in",text:res.error});
  };
  // Role switching now re-authenticates as the seeded role account (demo only) and
  // reloads scoped data. In live mode a user has one role, so this is disabled.
  const handleSetRole= (r) => { if (canViewAs && onViewAs) onViewAs(r); };

  // Android's Back button does what each screen's own back link does, and from
  // Home it puts the app in the background. Read through a ref so the one
  // listener always sees the current screen.
  const backRef = useRef(null);
  backRef.current = () => {
    switch (screen) {
      case "home":      minimizeNativeApp(); return;
      case "messages":  if (chatBack.current) chatBack.current(); else handleNav("home"); return;
      case "renewals":  if (renewalBack.current) renewalBack.current(); else handleNav("home"); return;
      case "available": if (rentalBack.current) rentalBack.current(); else handleNav("home"); return;
      case "assign":    setScreen("detail"); return;
      case "templates": setScreen("inspection"); return;
      case "detail": case "inspection": case "neworder": goBack(); return;
      default:          handleNav("home");
    }
  };
  useEffect(() => onAndroidBack(() => backRef.current?.()), []);

  // Writes were fire-and-forget: the optimistic change stayed on screen and any
  // server error was swallowed, so a resident could be shown "request submitted"
  // for a request the office never received. Each write now awaits the server,
  // restores the previous state if it failed, and returns the outcome so the
  // caller can say something true.
  //
  // Each one changes only its own record in the list as it is by then. Putting
  // back a copy of the whole list undid whatever else was saved while it waited.
  const handleCreated = async (o) => {
    setOrders(list=>[o, ...list]);
    if (!api?.createOrder) return {ok:true};
    try {
      const {order: saved, warning} = await api.createOrder(o);
      // Keep what the server actually stored — its id is the real one. Found by
      // the object: the made-up id can match a real job's.
      setOrders(list=>[saved || o, ...list.filter(x=>x!==o)]);
      return {ok:true, warning: warning || null};
    } catch (e) {
      setOrders(list=>list.filter(x=>x!==o));
      return {ok:false, error:e.message};
    }
  };

  const handleInspectionDone = async (rec, form) => {
    setNotice("");
    setInspections(list=>[rec, ...list]);
    if (!api?.addInspection) return {ok:true};
    try {
      const saved = await api.addInspection(rec);
      setInspections(list=>[saved || rec, ...list.filter(x=>x.id!==rec.id)]);
      return {ok:true};
    } catch (e) {
      setInspections(list=>list.filter(x=>x.id!==rec.id));
      const left = form && inspectionDraft.current.busy !== rec.id;
      if (left) { unsavedReports.current.push(form); putBackReport(); }
      const waits = unsavedReports.current.includes(form);   // another one is being filled in
      setNotice(left ? {text:`The inspection of ${rec.property} wasn't saved. ${e.message} ${waits?"Your answers are kept, and come up after this one.":"Tap here for your answers."}`, inspection:!waits}
        : `That inspection wasn't saved. ${e.message}`);
      return {ok:false, error:e.message};
    }
  };

  const updateOrderLocal = async (id, patch) => {
    setNotice("");
    const before = orders.find(o=>o.id===id);
    setOrders(list=>list.map(o=>o.id===id?{...o,...patch}:o));
    if (!api?.updateOrder) return {ok:true};
    try {
      const {order: saved, warning} = await api.updateOrder(id, patch);
      if (warning) {
        // The photos or note didn't all store. Show what the server really has,
        // so a job with no proof isn't left looking submitted. Only these
        // fields: the server's copy here doesn't carry the contractor.
        if (saved?.status) setOrders(prev=>prev.map(o=>o.id===id?{...o,status:saved.status,vendorCompleted:!!saved.vendorCompleted,completionPhotos:saved.completionPhotos,photoAdded:saved.photoAdded,completionNote:saved.completionNote}:o));
        setNotice({title:"Not everything saved",text:warning});
      }
      return {ok:true, warning};
    } catch (e) {
      const undo = Object.fromEntries(Object.keys(patch).map(k=>[k,before?.[k]]));
      setOrders(list=>list.map(o=>o.id===id?{...o,...undo}:o));
      setNotice(`That change wasn't saved. ${e.message}`);
      return {ok:false, error:e.message};
    }
  };

  // Lists the server couldn't read this time. They arrive empty, which must not
  // be shown as "there are none".
  const notRead = (what) => (initial.unavailable || []).includes(what);

  const homeScreen = role==="employee"
    ? <EmployeeHome me={me} orders={orders} onNav={handleNav} onMessage={openChat} onOrder={handleOrder} role={role} setRole={handleSetRole} />
    : role==="resident"
    ? <ResidentHome me={me} api={api} balance={initial.myBalance||null} orders={orders} onOrder={handleOrder} onCreated={handleCreated} onNav={handleNav} onMessage={openChat} submissionsReachOffice={initial.submissionsReachOffice!==false} role={role} setRole={handleSetRole} />
    : role==="vendor"
    ? <VendorHome me={me} orders={orders} onOrder={handleOrder} role={role} setRole={handleSetRole} />
    : role==="applicant"
    ? <ApplicantHome me={me} applicationsEnabled={initial.applicationsEnabled!==false} role={role} setRole={handleSetRole} />
    : <OwnerHome me={me} inspections={inspections} inspectionsUnread={notRead("inspections")} balances={initial.balances} properties={initial.properties} balancesEnabled={initial.balancesEnabled!==false} role={role} setRole={handleSetRole} />;

  const sharedProps = {role, setRole:handleSetRole, canViewAs, me, properties:initial.properties};
  const navActive = ["detail","assign","inspection","inspections","neworder","templates","ownerreport","rollout","map"].includes(screen) ? "orders" : ["available","renewals"].includes(screen) ? "home" : screen;

  // One place that knows what is real: the live vendor roster, and whether
  // writes/notifications actually reach anywhere (they don't while Buildium is
  // read-only, so the UI must not claim otherwise).
  const live = {
    // No demo fallback: an empty roster must read as empty, not as five invented firms.
    vendors: initial.vendors || [],
    properties: initial.properties || [],
    syncs: initial.submissionsReachOffice !== false,
    notificationsEnabled: initial.messagingEnabled !== false,
    // Whether this role is told which contractor is on a job.
    vendorVisible: initial.vendorVisible !== false,
    // Whether assigning a contractor is written into Buildium, or is only a note
    // in this app. A separate switch from `syncs` because raising a work order is
    // the one write that can email someone outside the office.
    assignsInBuildium: initial.assignmentsReachBuildium !== false,
  };

  // `role` here is the account's real role, not the demo-switched one — an
  // employee looking around as a resident should not see their own face on the
  // resident badge.
  const meCtx = {userId: me?.id, role: me?.role, avatarVersion, bumpAvatar: ()=>setAvatarVersion(v=>v+1)};

  return (
    <LiveCtx.Provider value={live}>
    <MeCtx.Provider value={meCtx}>
    <div style={{background:"#071223",display:"flex",alignItems:"center",justifyContent:"center",minHeight:"100vh",padding:"0"}}>
      {/* Fills the screen on a real phone; keeps the demo frame on desktop. */}
      <div className="fl-app" style={{width:"min(390px,100vw)",height:"min(844px,100dvh)",background:C.bg,overflow:"hidden",display:"flex",flexDirection:"column",fontFamily:"var(--font-body), -apple-system, sans-serif",WebkitFontSmoothing:"antialiased",MozOsxFontSmoothing:"grayscale",position:"relative"}}>
        <style>{`
          /* Desktop keeps the phone-frame presentation for demos; a real phone
             gets the full screen instead of a 390px letterbox. */
          .fl-app{border-radius:44px;box-shadow:0 0 0 10px #1C1C1E,0 0 0 12px #3A3A3C,0 40px 100px rgba(0,0,0,.8)}
          @media (max-width:460px){.fl-app{border-radius:0;box-shadow:none}}
          /* Comfortable tap targets for the small back/action links. */
          .fl-tap{display:inline-flex;align-items:center;min-height:34px;padding:4px 8px 4px 0}
          .fl-app *{-webkit-tap-highlight-color:transparent;scrollbar-width:none}
          .fl-app ::-webkit-scrollbar{display:none}
          .fl-app button,.fl-app [style*="cursor: pointer"],.fl-app [style*="cursor:pointer"]{transition:transform .14s ease,opacity .14s ease,box-shadow .14s ease,background-color .14s ease,border-color .14s ease,color .14s ease}
          .fl-app button:active,.fl-app [style*="cursor: pointer"]:active,.fl-app [style*="cursor:pointer"]:active{transform:scale(.97)}
          .fl-app input:focus:not([style*="transparent"]),.fl-app textarea:focus,.fl-app select:focus{border-color:${C.primary} !important;box-shadow:0 0 0 3px rgba(13,27,51,.14)}
        `}</style>
        {/* A write that failed after the screen already moved on. Tapping dismisses. */}
        {notice && (
          <div onClick={()=>{ if(notice.inspection&&screen!=="inspection") openFrom("inspection"); setNotice(""); }} className="fl-fade" style={{position:"absolute",top:12,left:12,right:12,zIndex:60,background:"#FEF2F2",border:"1px solid #FECACA",borderRadius:13,padding:"11px 13px",display:"flex",gap:10,alignItems:"flex-start",boxShadow:"0 10px 30px rgba(0,0,0,.22)",cursor:"pointer"}}>
            <Icon name="warning" size={17} style={{color:"#B91C1C",marginTop:1,flexShrink:0}} />
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:12.5,fontWeight:700,color:"#B91C1C",marginBottom:2}}>{notice.title||"Not saved"}</div>
              <div style={{fontSize:11.5,color:"#B91C1C",opacity:.9,lineHeight:1.45,wordBreak:"break-word"}}>{notice.text||notice}</div>
            </div>
          </div>
        )}
        {screen==="home"       && homeScreen}
        {screen==="orders"     && <OrdersScreen      key={orderList} orders={orders} filter={orderFilter} setFilter={setOrderFilter} q={orderSearch} setQ={setOrderSearch} scrollRef={orderScroll} onOrder={handleOrder} onNav={handleNav} onNewOrder={()=>openFrom("neworder")} onInspection={()=>openFrom("inspection")} {...sharedProps} />}
        {screen==="detail"     && selectedOrder   && <DetailScreen   order={selectedOrder}  orders={orders} setOrders={setOrders} onUpdateOrder={updateOrderLocal} onBack={goBack} backLabel={backLabel} onAssign={handleAssign} onMessage={openChat} {...sharedProps} />}
        {screen==="assign"     && assigningOrder  && <AssignScreen   order={assigningOrder} orders={orders} setOrders={setOrders} onUpdateOrder={updateOrderLocal} onBack={()=>setScreen("detail")} {...sharedProps} />}
        {screen==="messages"   && <MessagesScreen orders={orders} seen={seen} markSeen={markSeen} onNav={handleNav} target={chatTarget} onTargetUsed={chatOpened} backRef={chatBack} onUnread={setUnread} {...sharedProps} />}
        {screen==="profile"    && <ProfileScreen     me={me} role={role} setRole={handleSetRole} onNav={handleNav} onSignOut={handleSignOut} onAccountDeleted={onAccountDeleted} canViewAs={canViewAs} ownerBalance={initial.myOwnerBalance||null} />}
        {screen==="inspections"&& <InspectionsScreen onBack={()=>handleNav("home")} onNewInspection={()=>openFrom("inspection")} {...sharedProps} />}
        {screen==="inspection" && <InspectionScreen  key={inspectionForm} draft={inspectionDraft} onBack={goBack} backLabel={backLabel} templates={templates} templatesUnread={notRead("templates")} onManageTemplates={()=>setScreen("templates")} onInspectionDone={handleInspectionDone} onDone={()=>setScreen("inspections")} {...sharedProps} />}
        {screen==="map"        && <MapScreen         onBack={()=>handleNav("home")} {...sharedProps} />}
        {screen==="ownerreport"&& <OwnerReportScreen onBack={()=>handleNav("home")} {...sharedProps} />}
        {screen==="rollout"    && <RolloutScreen     onBack={()=>handleNav("home")} {...sharedProps} />}
        {screen==="renewals"   && role==="employee" && <RenewalsScreen onBack={()=>handleNav("home")} backRef={renewalBack} {...sharedProps} />}
        {screen==="available"  && <AvailableScreen   onBack={()=>handleNav("home")} backRef={rentalBack} {...sharedProps} />}
        {screen==="templates"  && <TemplatesScreen   onBack={()=>setScreen("inspection")} templates={templates} templatesUnread={notRead("templates")} setTemplates={setTemplates} api={api} onFailed={setNotice} {...sharedProps} />}
        {screen==="neworder"   && <NewWorkOrderScreen onBack={goBack} onSent={()=>handleNav("orders")} onCreated={handleCreated} {...sharedProps} />}
        <NavBar active={navActive} onNav={handleNav} role={role} unread={unread} />
      </div>
    </div>
    </MeCtx.Provider>
    </LiveCtx.Provider>
  );
}
