import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { usePublicSite } from "@/hooks/publicSiteContext";
import { moduleOn } from "@/lib/modules";
import { supabase } from "@/pages/admin/lib/supabase";
import { cmsPageAtPath, normalizeCmsPath } from "@/lib/cmsPath";
import { calendlyEmbedSrc } from "@/lib/calendly";
import CourseCard from "./CourseCard";
import DocumentLibrary from "./DocumentLibrary";
import HtmlContent from "./HtmlContent";
import PageHero from "./PageHero";
import Seo from "./Seo";

const button = "inline-flex items-center gap-2 rounded-md px-5 py-3 text-sm font-semibold transition-colors";

function Home() {
  const { data } = usePublicSite();
  const { settings } = data;
  const page = cmsPageAtPath(data.pages, "/"), picture = settings.homeHeroImages[0], courses = data.featuredCourses.slice(0, 6);
  return <>
    <Seo title={page?.seoTitle || settings.name} description={page?.seoDescription || settings.name} path="/" />
    <section className="relative overflow-hidden bg-ink text-white">
      {picture ? <img src={picture} alt="" fetchPriority="high" decoding="async" className="absolute inset-0 h-full w-full object-cover opacity-40" /> : <div aria-hidden="true" className="absolute inset-0 bg-gradient-to-br from-primary-700 to-primary-950" />}
      <div className="site-container relative py-20 md:py-28">
        <h1 className="max-w-3xl font-heading text-4xl font-bold leading-tight tracking-tight md:text-5xl">{page?.title || settings.name}</h1>
        {page?.body.trim() ? <div className="mt-5 max-w-2xl text-lg text-white/90 [&_a]:text-white [&_a]:underline [&_p]:text-white/90"><HtmlContent html={page.body} /></div> : null}
        <div className="mt-8 flex flex-wrap gap-3">
          <Link to="/our-courses" className={`${button} bg-white text-ink hover:bg-white/90`}>See our courses<i className="ri-arrow-right-line" aria-hidden="true" /></Link>
          <Link to="/enroll-now" className={`${button} border border-white/70 text-white hover:bg-white/10`}>Enrol now</Link>
        </div>
      </div>
    </section>
    {courses.length ? <section className="bg-background-100 py-section-sm"><div className="site-container">
      <div className="flex flex-wrap items-end justify-between gap-3"><h2 className="font-heading text-3xl font-semibold text-ink">Our courses</h2><Link to="/our-courses" className="text-sm font-semibold text-primary-700 hover:underline">All courses</Link></div>
      <div className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{courses.map((course) => <CourseCard key={course.slug} course={course} />)}</div>
    </div></section> : null}
    <Contact />
  </>;
}

function Contact() {
  const { settings } = usePublicSite().data;
  const rows = [["ri-map-pin-line", "Address", settings.address, null], ["ri-phone-line", "Phone", settings.phone, settings.phoneHref], ["ri-mail-line", "Email", settings.email, settings.emailHref]].filter(([, , value]) => value) as [string, string, string, string | null][];
  if (!rows.length) return null;
  return <section className="bg-background-50 py-section-sm"><div className="site-container">
    <h2 className="font-heading text-3xl font-semibold text-ink">Contact us</h2>
    <dl className="mt-8 grid gap-6 md:grid-cols-3">{rows.map(([icon, label, value, href]) => <div key={label} className="rounded-card border border-background-200 p-6">
      <dt className="flex items-center gap-2 text-sm font-semibold text-foreground-600"><i className={`${icon} text-lg text-primary-600`} aria-hidden="true" />{label}</dt>
      <dd className="mt-2 break-words text-base text-foreground-950">{href ? <a href={href} className="hover:text-primary-700 hover:underline">{value}</a> : value}</dd>
    </div>)}</dl>
  </div></section>;
}

/** The website pages of an organisation other than the first: its own saved words in the site's layout, never the first one's built-in pages. */
export default function RtoSitePage({ path }: { path: string }) {
  const { data, status } = usePublicSite();
  const page = cmsPageAtPath(data.pages, path), title = page?.title ?? (path === "/contact" ? "Contact Us" : path === "/forms-policies" ? "Forms & Policies" : status === "loading" ? "Loading…" : "Page not found");
  // the question form is there only while the organisation takes enquiries (Social settings)
  const asks = moduleOn("social") && (path === "/contact" || path === "/become-an-agent"), [enquire, setEnquire] = useState(false);
  useEffect(() => { let here = true; if (!asks) { setEnquire(false); return; } void supabase.rpc("social_enquiry_page", { p_code: null }).then(({ data: d }) => { if (here) setEnquire(Boolean((d as { open?: boolean } | null)?.open)); }); return () => { here = false; }; }, [asks]);
  const booking = path === "/contact" && data.settings.calendlyUrl ? calendlyEmbedSrc(data.settings.calendlyUrl, window.location.hostname) : "";
  const forms = path === "/forms-policies" || path === "/become-an-agent" || path === "/contact" ? data.forms.filter((form) => form.submissionApproved && form.submitUrl).filter((form) => path === "/forms-policies" || (path === "/contact" ? /contact|enquir/i : /agent/i).test(form.name)) : [];
  if (path === "/") return <Home />;
  return <>
    <Seo title={page?.seoTitle || title} description={page?.seoDescription || title} path={normalizeCmsPath(path) || path} />
    <PageHero title={title} />
    <section className="bg-background-50 py-section-sm"><div className="site-container">
      {page?.body.trim() ? <HtmlContent html={page.body} /> : null}
      {!page && title === "Page not found" ? <p className="text-foreground-700">This page is not on our website. <Link to="/" className="font-semibold text-primary-700 underline">Go to the home page</Link></p> : null}
      {enquire ? <Link to="/enquire" className={`${button} mt-6 bg-primary-600 text-white hover:bg-primary-700`}>Send us your question<i className="ri-arrow-right-line" aria-hidden="true" /></Link> : null}
      {booking ? <iframe title="Book a call" src={booking} className="mt-6 block h-[720px] w-full border-0" /> : null}
      {forms.length ? <div className="mt-8"><h2 className="font-heading text-2xl font-semibold text-ink">Forms</h2><ul className="mt-4 grid gap-3 sm:grid-cols-2">{forms.map((form) => <li key={form.id}><Link to={`/forms/${form.id}`} className="flex items-center justify-between rounded-card border border-background-200 px-5 py-4 font-medium text-foreground-900 hover:border-primary-300 hover:text-primary-700">{form.name}<i className="ri-arrow-right-line" aria-hidden="true" /></Link></li>)}</ul></div> : null}
      {path === "/forms-policies" ? <div className="mt-10"><DocumentLibrary /></div> : null}
    </div></section>
    {path === "/contact" ? <Contact /> : null}
  </>;
}
