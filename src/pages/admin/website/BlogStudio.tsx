import { useState } from "react";
import { Link } from "react-router-dom";
import type { AdminArticle } from "@/lib/websiteAdminApi";
import { uploadCmsImage } from "../lib/storage";
import { Button, Field, Select, TextInput } from "../components/ui";
import { invoke, social, messageOf } from "../social/api";
import type { BlogDraft, BlogLink } from "../../../../supabase/functions/_shared/social/blog";


const blogReview = (p: Partial<AdminArticle>) => ({slug:p.slug,title:p.title,body:p.body,summary:p.summary,topic:p.topic,image:p.image,image_alt:p.image_alt,author:p.author,course_slug:p.course_slug,seo_title:p.seo_title,seo_description:p.seo_description,seo_keywords:p.seo_keywords});
function blogText(d: BlogDraft) {
  return [d.intro,...d.sections.flatMap(s=>["## "+s.heading,...s.paragraphs])].join("\n\n").slice(0,40000);
}
type Result = { draft: BlogDraft; links: BlogLink[] };
type Stats = { views: number; clicks: number; enquiries: number };
export default function BlogStudio({ draft, saved, onChange, onReload }: { draft: Partial<AdminArticle>; saved: AdminArticle|null; onChange: (fn: (d: Partial<AdminArticle>)=>Partial<AdminArticle>)=>void; onReload: ()=>void }) {
  const [topic,setTopic]=useState(draft.title || "");
  const [generated,setGenerated]=useState<Result|null>(null);
  const [captions,setCaptions]=useState<string[]>([]);
  const [busy,setBusy]=useState(false), [message,setMessage]=useState("");
  const [scene,setScene]=useState("study"),[alt,setAlt]=useState("Illustration of a study space");
  const [day,setDay]=useState(""),[time,setTime]=useState("09:00");
  const [stats,setStats]=useState<Stats|null>(null);
  const [preview,setPreview]=useState(false);
  const [review,setReview]=useState(false);
  const unchanged=!!saved && JSON.stringify(blogReview(saved))===JSON.stringify(blogReview(draft)) && saved.status===draft.status;
  const run=async(job:()=>Promise<void>)=>{setBusy(true);setMessage("");try{await job();}catch(e){setMessage(messageOf(e));}finally{setBusy(false);}};
  const generate=(forSocial=false)=>void run(async()=>{
    const r=await invoke<Result>("social-maker",{action:"blog",topic:forSocial?saved?.title:topic,pageId:(forSocial||saved)?saved?.id:undefined});
    if(forSocial){setCaptions(r.draft.captions);setReview(false);}else setGenerated(r);
  });
  return <div className="space-y-3 rounded-lg border border-background-200 p-4" data-testid="blog-studio">
    <h3 className="text-base font-semibold">AI Blog Studio</h3>
    {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
    <p className="text-xs text-foreground-600">AI uses approved CMS and course information and the existing Social AI allowance. Review all facts and claims before publishing. No content is posted automatically by AI.</p>
    <Field label="Topic or article brief"><TextInput value={topic} onChange={e=>setTopic(e.target.value)} placeholder="e.g. Preparing for vocational study in Australia" /></Field>
    <div className="flex flex-wrap gap-2"><Button disabled={busy||!topic.trim()} onClick={()=>generate()} icon="ri-magic-line">{saved?"Generate refreshed article":"Generate article & SEO"}</Button><Button variant="outline" disabled={busy} onClick={()=>{setTopic("Suggest relevant blog topics for prospective vocational students");void run(async()=>{setGenerated(await invoke<Result>("social-maker",{action:"blog",topic:"Suggest relevant blog topics for prospective vocational students"}));});}}>Suggest topics</Button></div>
    {generated && <div className="space-y-2 rounded-md bg-background-100 p-3">
      <p className="font-semibold">{generated.draft.title}</p><p className="text-sm">{generated.draft.seoDescription}</p>
      <p className="text-xs">Keywords: {generated.draft.keywords.join(", ")}</p>
      <div className="flex flex-wrap gap-2">{generated.draft.topics.map(t=><Button key={t} variant="outline" onClick={()=>setTopic(t)}>{t}</Button>)}</div>
      <div className="whitespace-pre-wrap text-sm">{blogText(generated.draft)}</div><div className="text-xs">Suggested internal links: {generated.links.filter(l=>generated.draft.links.includes(l.path)).map(l=>l.title).join(", ")||"None"}</div>
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      {saved?.status==="published" && <p className="text-xs">Applying this update will take the live article off the website when you save. Review the new draft and publish it again when ready.</p>}
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      <Button disabled={busy} onClick={()=>{const r=generated;onChange(d=>({...d,ai_draft:saved?.status==="published",title:r.draft.title,slug:saved?d.slug:r.draft.slug.slice(0,81),summary:r.draft.seoDescription,body:blogText(r.draft),seo_title:r.draft.seoTitle,seo_description:r.draft.seoDescription,seo_keywords:r.draft.keywords.join(", ").slice(0,800),course_slug:d.course_slug||r.draft.links.find(l=>l.startsWith("/courses/"))?.slice(9)||""}));setGenerated(null);}}>Use as editable draft</Button>
    </div>}
    <div className="grid gap-2 sm:grid-cols-2"><Field label="AI illustration"><Select value={scene} onChange={e=>setScene(e.target.value)}>{["study","workshop","tools","graduation","abstract"].map(s=><option key={s}>{s}</option>)}</Select></Field><Field label="Image description"><TextInput value={alt} onChange={e=>setAlt(e.target.value)} /></Field></div>
    {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
    <Button variant="outline" disabled={busy||!alt.trim()||(saved?.status==="published"&&!draft.ai_draft)} onClick={()=>void run(async()=>{const r=await invoke<{image:string}>("social-maker",{action:"visual",scene});const bytes=Uint8Array.from(atob(r.image),c=>c.charCodeAt(0));const url=await uploadCmsImage(new File([bytes],"ai-blog-illustration.jpg",{type:"image/jpeg"}));onChange(d=>({...d,image:url,image_alt:alt}));})}>Generate illustration into Media</Button>
    <Button variant="outline" onClick={()=>setPreview(!preview)}>{preview?"Hide preview":"Preview article"}</Button>
    {preview && <div className="rounded-lg border p-3"><h2 className="text-xl font-bold">{draft.title}</h2><div className="whitespace-pre-wrap">{draft.body}</div></div>}
    {saved && <div className="space-y-2 border-t pt-3">
      <h4 className="font-semibold">Publishing & performance</h4>
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      {saved.blog_publish_at && <p className="text-sm">Scheduled: {new Date(saved.blog_publish_at).toLocaleString("en-AU",{timeZone:"Australia/Melbourne"})} (Melbourne)</p>}
      {!unchanged && <p className="text-xs">Save and reopen your article before scheduling or creating social drafts.</p>}
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      {saved.status==="draft" && <><div className="flex flex-wrap gap-2"><label className="text-sm">Publish date (Melbourne)<input className="block rounded-md border bg-transparent p-2" type="date" value={day} onChange={e=>{setDay(e.target.value);setReview(false);}} /></label><label className="text-sm">Time<input className="block rounded-md border bg-transparent p-2" type="time" value={time} onChange={e=>{setTime(e.target.value);setReview(false);}} /></label></div>
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/>I reviewed the saved article and approve publication.</label>
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      <Button disabled={busy||!unchanged||!review||!day||!time} onClick={()=>void run(async()=>{await social("cms_blog_schedule",{p_id:saved.id,p_when:day+" "+time+" Australia/Melbourne",p_review:{updated_at:saved.updated_at}},true);setMessage("Publication scheduled.");setReview(false);onReload();})}>Approve & schedule</Button>
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      {saved.blog_publish_at && <Button variant="outline" disabled={busy} onClick={()=>void run(async()=>{await social("cms_blog_schedule",{p_id:saved.id,p_when:null,p_review:null},true);setMessage("Schedule cancelled.");onReload();})}>Cancel schedule</Button>}</>}
      <Button variant="outline" disabled={busy} onClick={()=>void run(async()=>setStats(await social<Stats>("cms_blog_stats",{p_id:saved.id})))}>Load analytics</Button>
      {stats && <p className="text-sm">{stats.views} recorded page loads · {stats.clicks} tracked social clicks · {stats.enquiries} linked social enquiries</p>}
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      {saved.status==="published" && <><h4 className="font-semibold">Repurpose for Social</h4><Button disabled={busy||!unchanged} onClick={()=>generate(true)}>Generate five social captions</Button>
      {captions.map((c,i)=><label key={i} className="block text-sm font-medium">Caption {i+1}<textarea className="mt-1 w-full rounded-md border bg-transparent p-2" value={c} rows={3} onChange={e=>{setCaptions(old=>old.map((x,j)=>i===j?e.target.value:x));setReview(false);}}/></label>)}
      {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
      {captions.length===5 && <Button disabled={busy||!unchanged||captions.some(c=>!c.trim())} onClick={()=>void run(async()=>{const n=await social<number>("cms_blog_social",{p_id:saved.id,p_captions:captions},true);setCaptions([]);setMessage(n+" drafts created. Choose channels, formats and approval in Social Planner.");})}>Create five drafts in Social</Button>}
      <div className="flex flex-wrap gap-3 text-primary-600 underline"><Link to="/admin/social?tab=planner">Open Social Planner</Link><Link to={"/admin/social?tab=create&make=carousel&blog="+encodeURIComponent(saved.id)}>Create carousel from blog</Link><Link to={"/admin/social?tab=create&make=short&blog="+encodeURIComponent(saved.id)}>Create short from blog</Link></div></>}
    </div>}
    {/* // rule-policy: technical website 2027-01-02 owner (BLOG-STUDIO): fixed display or draft workflow; no configurable value. */}
    {busy && <p role="status" className="text-sm">Working…</p>}{message && <p role="status" className="text-sm">{message}</p>}
  </div>;
}
