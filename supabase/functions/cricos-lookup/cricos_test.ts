import { foeCode, joinLocations, mapCricos, toBoolean, toInteger, toMoney, toText } from "./cricos.ts";

const assert = (ok: boolean, message = "Assertion failed") => { if (!ok) throw new Error(message); };
const same = (actual: unknown, expected: unknown) =>
  assert(JSON.stringify(actual) === JSON.stringify(expected), `Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);

Deno.test("fee strings become numbers", () => {
  same(toMoney("$15,000.00"), 15000);
  same(toMoney("$1,000.50"), 1000.5);
  same(toMoney("16000"), 16000);
  same(toMoney(" $ 0.00 "), 0);
  same(toMoney("POA"), null);
  same(toMoney(""), null);
  same(toMoney(null), null);
});

Deno.test("Yes/No become booleans and everything else null", () => {
  same(toBoolean("Yes"), true);
  same(toBoolean("No"), false);
  same(toBoolean(" yes "), true);
  same(toBoolean(""), null);
  same(toBoolean(null), null);
  same(toBoolean("Maybe"), null);
});

Deno.test("nulls and empty values stay null; integers parse", () => {
  same(toText(null), null);
  same(toText("   "), null);
  same(toText(66), "66");
  same(toInteger(66), 66);
  same(toInteger("360"), 360);
  same(toInteger(null), null);
  same(toInteger("n/a"), null);
});

Deno.test("Field of Education code is the part before ' - '", () => {
  same(foeCode("030503 - Vehicle Mechanics"), "030503");
  same(foeCode("03 - Engineering and Related Technologies"), "03");
  same(foeCode("Vehicle Mechanics"), null);
  same(foeCode(null), null);
});

const course = {
  "CRICOS Provider Code": "04114B", "Institution Name": "Indopacific Global Pty Ltd", "CRICOS Course Code": "112739C",
  "Course Name": "Certificate III in Light Vehicle Mechanical Technology", "VET National Code": "AUR30620", "Dual Qualification": "No",
  "Field of Education 1 Broad Field": "03 - Engineering and Related Technologies",
  "Field of Education 1 Narrow Field": "0305 - Automotive Engineering and Technology",
  "Field of Education 1 Detailed Field": "030503 - Vehicle Mechanics",
  "Field of Education 2 Broad Field": null, "Field of Education 2 Narrow Field": null, "Field of Education 2 Detailed Field": null,
  "Course Level": "Certificate III", "Foundation Studies": "No", "Work Component": "No", "Work Component Hours/Week": null,
  "Work Component Weeks": null, "Work Component Total Hours": null, "Course Language": "English", "Duration (Weeks)": 66,
  "Tuition Fee": "$15,000.00", "Non Tuition Fee": "$1,000.00", "Estimated Total Course Cost": "$16,000.00", "Expired": "No",
};
const institution = {
  "CRICOS Provider Code": "04114B", "Trading Name": "Skyline Institute of Technology", "Institution Name": "Indopacific Global Pty Ltd",
  "Institution Type": "Private", "Institution Capacity": "360", "Website": null, "Postal Address Line 1": "Level 8 310 King St",
  "Postal Address Line 2": null, "Postal Address Line 3": null, "Postal Address Line 4": null, "Postal Address City": "MELBOURNE",
  "Postal Address State": "VIC", "Postal Address Postcode": "3000",
};
const location = {
  "CRICOS Provider Code": "04114B", "Institution Name": "Indopacific Global Pty Ltd", "Location Name": "Skyline Institute of Technology",
  "Location Type": "Location owned and operated by provider", "Address Line 1": "Level 8 310 King St", "Address Line 2": null,
  "Address Line 3": null, "Address Line 4": null, "City": "Melbourne", "State": "VIC", "Postcode": "3000",
};
const courseLocation = { "CRICOS Provider Code": "04114B", "CRICOS Course Code": "112739C", "Location Name": "Skyline Institute of Technology", "Location City": "Melbourne", "Location State": "VIC" };

Deno.test("112739C maps every register field (acceptance data)", () => {
  const { fields, locations, warnings } = mapCricos({ courses: [course], institutions: [institution], locations: [location], courseLocations: [courseLocation] });
  same(fields.cricos_course_name, "Certificate III in Light Vehicle Mechanical Technology");
  same(fields.cricos_vet_national_code, "AUR30620");
  same(fields.cricos_duration_weeks, 66);
  same([fields.cricos_tuition_fee, fields.cricos_non_tuition_fee, fields.cricos_total_cost], [15000, 1000, 16000]);
  same([fields.cricos_foe1_detailed, fields.cricos_foe1_detailed_code, fields.cricos_foe1_broad_code], ["030503 - Vehicle Mechanics", "030503", "03"]);
  same([fields.cricos_foe2_broad, fields.cricos_foe2_broad_code], [null, null]);
  same([fields.cricos_dual_qualification, fields.cricos_has_work_component, fields.cricos_expired], [false, false, false]);
  same(fields.cricos_work_component_weeks, null);
  same([fields.institution_trading_name, fields.institution_name, fields.institution_type, fields.institution_capacity],
    ["Skyline Institute of Technology", "Indopacific Global Pty Ltd", "Private", 360]);
  same([fields.institution_postal_address_line_1, fields.institution_postal_city, fields.institution_postal_state, fields.institution_postal_postcode],
    ["Level 8 310 King St", "MELBOURNE", "VIC", "3000"]);
  same(locations.length, 1);
  same([locations[0].location_name, locations[0].city, locations[0].state, locations[0].postcode], ["Skyline Institute of Technology", "Melbourne", "VIC", "3000"]);
  same(warnings, []);
});

Deno.test("warnings: other provider, expired, no VET code", () => {
  const { warnings } = mapCricos({ courses: [{ ...course, "CRICOS Provider Code": "00001A", "Expired": "Yes", "VET National Code": null }], institutions: [], locations: [], courseLocations: [] });
  same(warnings.length, 3);
  assert(warnings[0].includes("00001A"));
});

Deno.test("an unmatched course location keeps its name, city and state", () => {
  same(joinLocations([{ "Location Name": "Other Campus", "Location City": "Sydney", "Location State": "NSW" }], [location]), [{
    location_name: "Other Campus", location_type: null, address_line_1: null, address_line_2: null, address_line_3: null,
    address_line_4: null, city: "Sydney", state: "NSW", postcode: null,
  }]);
});

// CRICOS-SITE (owner 2026-12-15): the CRICOS site's pages, trimmed from the real markup.
import { hiddenFields, parseCourseDetail, parseCourseList } from "./site.ts";
const LIST = `<input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="abc&amp;1" />
<tr class="gridRow" tabindex="0" onclick="javascript:if&#32;(gridsActive)&#32;{&#32;gridsActive=false;&#32;__doPostBack(&#39;ctl00$cphDefaultPage$locationList$gridSearchResults&#39;,&#39;click-0&#39;);&#32;}"><td>Skyline Institute of Technology</td><td>VIC</td><td>13</td></tr>
<tr class="gridRow" tabindex="0" onclick="javascript:if&#32;(gridsActive)&#32;{&#32;gridsActive=false;&#32;__doPostBack(&#39;ctl00$cphDefaultPage$courseList$gridSearchResults&#39;,&#39;click-3&#39;);&#32;gridsActive=true;&#32;}">
  <td>Certificate III in Carpentry</td><td>Certificate III</td><td class="right">60</td></tr>`;
const DETAIL = `<span id="ctl00_cphDefaultPage_courseDetail_lblCourseName">Certificate III in Carpentry</span>
<span id="ctl00_cphDefaultPage_courseDetail_lblCourseCode">121650D</span><span id="ctl00_cphDefaultPage_courseDetail_lblVetNationalCode">CPC30326</span>
<span id="ctl00_cphDefaultPage_courseDetail_lblDualQualification">No</span><span id="ctl00_cphDefaultPage_courseDetail_lblFieldOfEducationBroad1">04 - Architecture and Building</span>
<span id="ctl00_cphDefaultPage_courseDetail_lblFieldOfEducationDetailed1">040311 - Carpentry and Joinery</span><span id="ctl00_cphDefaultPage_courseDetail_lblCourseLevel">Certificate III</span>
<span id="ctl00_cphDefaultPage_courseDetail_lblWorkComponent">No</span><span id="ctl00_cphDefaultPage_courseDetail_lblDuration">60</span>
<span id="ctl00_cphDefaultPage_courseDetail_lblTuition">17,000</span><span id="ctl00_cphDefaultPage_courseDetail_lblTotalCourseCost">20,000</span>
<span id="ctl00_cphDefaultPage_courseLocationList_gridSearchResults_ctl02_lblCourseLocations">VIC - Skyline Institute of Technology - Location owned and operated by provider</span>
<a id="ctl00_cphDefaultPage_institutionDetail_lnkProviderCode" href="../Institution/InstitutionDetails.aspx?ProviderID=4114">04114B</a>
<span id="ctl00_cphDefaultPage_institutionDetail_lblInstitutionName">Indopacific Global Pty Ltd</span>
<span id="ctl00_cphDefaultPage_institutionDetail_lblInstitutionPostalAddress">Level 8 310 King St <br/>MELBOURNE <br/>Victoria &nbsp;3000 <br/></span>`;

Deno.test("CRICOS site: the provider page's course rows and postback fields", () => {
  same(parseCourseList(LIST), [{ index: 3, name: "Certificate III in Carpentry", level: "Certificate III", weeks: "60" }]);
  same(hiddenFields(LIST).__VIEWSTATE, "abc&1");
});

Deno.test("CRICOS site: a course page maps like the data.gov.au rows", () => {
  const m = mapCricos(parseCourseDetail(DETAIL));
  same([m.fields.cricos_course_code, m.fields.cricos_vet_national_code, m.fields.cricos_provider_code, m.fields.cricos_duration_weeks], ["121650D", "CPC30326", "04114B", 60]);
  same([m.fields.cricos_tuition_fee, m.fields.cricos_total_cost, m.fields.cricos_foe1_broad_code, m.fields.cricos_foe1_detailed_code], [17000, 20000, "04", "040311"]);
  same([m.fields.institution_postal_address_line_1, m.fields.institution_postal_city, m.fields.institution_postal_state, m.fields.institution_postal_postcode],
    ["Level 8 310 King St", "MELBOURNE", "Victoria", "3000"]);
  same(m.locations.map(l => [l.location_name, l.state]), [["Skyline Institute of Technology", "VIC"]]);
  same(m.warnings, []);
});
