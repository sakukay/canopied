import type { LanguageCode } from "./api";

type LocalizedLabels = Record<LanguageCode, string>;

const RULE_LABELS: Record<string, LocalizedLabels> = {
  CASE_1_WDPA_OVERLAP: {
    en: "Inside protected forest",
    si: "රක්ෂිත වනාන්තරයක් තුළ පිහිටා ඇත",
    ta: "பாதுகாக்கப்பட்ட காட்டிற்குள் உள்ளது",
  },
  CASE_2_2020_FOREST_CLEARED: {
    en: "Forest clearing after 2020",
    si: "2020 න් පසු වන එළිපෙහෙළි කිරීම",
    ta: "2020க்குப் பிறகு காடு அழிக்கப்பட்டுள்ளது",
  },
  CASE_3_UNVERIFIED_POST_2020_LOSS: {
    en: "Permit needed for post-2020 clearing",
    si: "2020 න් පසු එළි කිරීම සඳහා බලපත්‍රය අවශ්‍යයි",
    ta: "2020க்குப் பிந்தைய நில சுத்திகரிப்பிற்கு அனுமதி தேவை",
  },
  CASE_4_RP_REPLANTING_REVIEW: {
    en: "Replanting review needed",
    si: "නැවත වගා කිරීමේ සමාලෝචනය අවශ්‍යයි",
    ta: "மீள்நடவு மதிப்பாய்வு தேவை",
  },
  CASE_5_POST_2020_NP_ON_FOREST: {
    en: "New planting on 2020 forest",
    si: "2020 වනාන්තරය මත නව වගාව",
    ta: "2020 காட்டில் புதிய நடவு",
  },
  CASE_6_POST_2020_NP_NON_FOREST: {
    en: "Forest-free new planting",
    si: "වනාන්තර හානියකින් තොර නව වගාව",
    ta: "காடழிப்பில்லாத புதிய நடவு",
  },
  CASE_7_PRE_CUTOFF_CLEAN: {
    en: "Forest-free. Ready to keep selling.",
    si: "වනාන්තර හානියකින් තොරයි. විකිණීමට සූදානම්.",
    ta: "காடழிப்பு இல்லை. தொடர்ந்து விற்கலாம்.",
  },
  CASE_8_PAPERWORK_OR_BOUNDARY_REVIEW: {
    en: "Paperwork or boundary review needed",
    si: "ලියකියවිලි හෝ මායිම් සමාලෝචනය අවශ්‍යයි",
    ta: "ஆவணம் அல்லது எல்லை மதிப்பாய்வு தேவை",
  },
};

const TOOL_LABELS: Record<string, LocalizedLabels> = {
  validate_traces_geometry: {
    en: "Checking plot boundary and area",
    si: "ඉඩම් මායිම සහ ප්‍රමාණය පරීක්ෂා කිරීම",
    ta: "நில எல்லை மற்றும் பரப்பளவைச் சரிபார்த்தல்",
  },
  convert_arp_to_ha: {
    en: "Converting Acres, Roods and Perches to hectares",
    si: "අක්කර, රූඩ් සහ පර්චස් හෙක්ටයාර බවට හැරවීම",
    ta: "ஏக்கர், ரூட், பேர்ச் அளவை ஹெக்டேராக மாற்றுதல்",
  },
  decode_rdd_permit: {
    en: "Reading rubber permit code",
    si: "රබර් බලපත්‍ර කේතය පරීක්ෂා කිරීම",
    ta: "இறப்பர் அனுமதி குறியீட்டைப் படித்தல்",
  },
  lookup_hdx_adm4: {
    en: "Finding Grama Niladhari village and district",
    si: "ග්‍රාම නිලධාරී වසම සහ දිස්ත්‍රික්කය සෙවීම",
    ta: "கிராம சேவகர் பிரிவு மற்றும் மாவட்டத்தைக் கண்டறிதல்",
  },
  check_four_way_consistency: {
    en: "Comparing deed, permit and map details",
    si: "ඔප්පුව, බලපත්‍රය සහ සිතියම් විස්තර සැසඳීම",
    ta: "உறுதி, அனுமதி மற்றும் வரைபட விவரங்களை ஒப்பிடுதல்",
  },
  check_wdpa_protected_forest: {
    en: "Checking distance to protected forests",
    si: "රක්ෂිත වනාන්තර වලට ඇති දුර පරීක්ෂා කිරීම",
    ta: "பாதுகாக்கப்பட்ட காடுகளுக்கான தூரத்தைச் சரிபார்த்தல்",
  },
  query_satellite_deforestation: {
    en: "Comparing 2020 and today satellite imagery",
    si: "2020 සහ අද චන්ද්‍රිකා ඡායාරූප සැසඳීම",
    ta: "2020 மற்றும் இன்றைய செயற்கைக்கோள் படங்களை ஒப்பிடுதல்",
  },
  compute_rrisl_capacity: {
    en: "Checking expected natural rubber yield",
    si: "අපේක්ෂිත ස්වාභාවික රබර් අස්වැන්න පරීක්ෂා කිරීම",
    ta: "எதிர்பார்க்கப்படும் இயற்கை இறப்பர் விளைச்சலைச் சரிபார்த்தல்",
  },
  evaluate_deterministic_verdict: {
    en: "Applying Sri Lanka rubber rule pack",
    si: "ශ්‍රී ලංකා රබර් නීති මාලාව යෙදීම",
    ta: "இலங்கை இறப்பர் விதிமுறையைப் பயன்படுத்துதல்",
  },
  search_eudr_knowledge_base: {
    en: "Looking up official EU manual rules",
    si: "නිල යුරෝපීය අත්පොත් නීති පරීක්ෂා කිරීම",
    ta: "அதிகாரப்பூர்வ ஐரோப்பிய கையேடு விதிகளைத் தேடுதல்",
  },
  build_rc123_checklist: {
    en: "Preparing Form RC123 and village checklist",
    si: "RC123 පෝරමය සහ ග්‍රාමීය පිරික්සුම් ලැයිස්තුව සැකසීම",
    ta: "படிவம் RC123 மற்றும் கிராமச் சரிபார்ப்புப் பட்டியலைத் தயாரித்தல்",
  },
  build_fix_card: {
    en: "Preparing plain-language fix steps",
    si: "නිවැරදි කිරීමේ පියවර සැකසීම",
    ta: "சரிசெய்யும் படிகளைத் தயாரித்தல்",
  },
  explain_verdict: {
    en: "Writing plain-language explanation",
    si: "සරල භාෂාවෙන් පැහැදිලි කිරීම ලිවීම",
    ta: "எளிய மொழியில் விளக்கத்தை எழுதுதல்",
  },
  parse_attached_document: {
    en: "Reading attached deed or permit photo",
    si: "අමුණා ඇති ඔප්පු හෝ බලපත්‍ර ඡායාරූපය කියවීම",
    ta: "இணைக்கப்பட்ட உறுதி அல்லது அனுமதிப் படத்தைப் படித்தல்",
  },
  fill_plot_form: {
    en: "Filling land details into form",
    si: "ඉඩම් විස්තර පෝරමයට පිරවීම",
    ta: "நில விவரங்களைப் படிவத்தில் நிரப்புதல்",
  },
  center_map_on_gn: {
    en: "Centering map on village",
    si: "ගම මත සිතියම කේන්ද්‍ර කිරීම",
    ta: "கிராமத்தின் மீது வரைபடத்தை மையப்படுத்துதல்",
  },
  run_plot_audit: {
    en: "Running full plot check",
    si: "සම්පූර්ණ ඉඩම් පරීක්ෂාව ක්‍රියාත්මක කිරීම",
    ta: "முழு நிலச் சரிபார்ப்பை இயக்குதல்",
  },
  run_watchdog_sweep: {
    en: "Scanning group for forest alerts",
    si: "වනාන්තර අනතුරු ඇඟවීම් සඳහා සමූහය පරිලෝකනය කිරීම",
    ta: "காடு எச்சரிக்கைகளுக்குக் குழுவைச் சோதித்தல்",
  },
  filter_workspace_view: {
    en: "Filtering plots in view",
    si: "දසුනේ ඇති ඉඩම් පෙරීම",
    ta: "காட்சியில் உள்ள நிலங்களை வடிகட்டுதல்",
  },
  generate_fix_card: {
    en: "Generating fix steps card",
    si: "නිවැරදි කිරීමේ කාඩ්පත සැකසීම",
    ta: "சரிசெய்யும் அட்டையை உருவாக்குதல்",
  },
  transcribe_audio: {
    en: "Listening to voice recording",
    si: "හඬ පටිගත කිරීමට සවන් දීම",
    ta: "குரல் பதிவைக் கேட்டல்",
  },
  get_group_overview: {
    en: "Reading group summary",
    si: "කණ්ඩායම් සාරාංශය කියවීම",
    ta: "குழுச் சுருக்கத்தைப் படித்தல்",
  },
  find_plots: {
    en: "Searching group plots",
    si: "කණ්ඩායම් ඉඩම් සෙවීම",
    ta: "குழு நிலங்களைத் தேடுதல்",
  },
  get_plot: {
    en: "Inspecting plot details",
    si: "ඉඩම් විස්තර පරීක්ෂා කිරීම",
    ta: "நில விவரங்களைப் பார்த்தல்",
  },
  get_yield_headroom: {
    en: "Calculating rubber yield headroom",
    si: "රබර් අස්වැන්න සීමාව ගණනය කිරීම",
    ta: "இறப்பர் விளைச்சல் வரம்பைக் கணக்கிடுதல்",
  },
  search_eudr_rules: {
    en: "Checking official EUDR rules",
    si: "නිල EUDR නීති පරීක්ෂා කිරීම",
    ta: "அதிகாரப்பூர்வ EUDR விதிகளைத் தேடுதல்",
  },
  open_plot: {
    en: "Opening plot on map",
    si: "සිතියමේ ඉඩම විවෘත කිරීම",
    ta: "வரைபடத்தில் நிலத்தைத் திறத்தல்",
  },
  filter_plots: {
    en: "Filtering plots on map",
    si: "සිතියමේ ඉඩම් පෙරීම",
    ta: "வரைபடத்தில் நிலங்களை வடிகட்டுதல்",
  },
  switch_view: {
    en: "Switching view",
    si: "දසුන මාරු කිරීම",
    ta: "காட்சியை மாற்றுதல்",
  },
  run_forest_sweep: {
    en: "Running forest clearing sweep",
    si: "වන එළිපෙහෙළි පරීක්ෂාව ක්‍රියාත්මක කිරීම",
    ta: "காடு அழிப்புச் சோதனையை இயக்குதல்",
  },
  prepare_volume_check: {
    en: "Updating volume check",
    si: "පරිමා පරීක්ෂාව යාවත්කාලීන කිරීම",
    ta: "அளவுச் சரிபார்ப்பைப் புதுப்பித்தல்",
  },
  open_add_plot: {
    en: "Opening add plot panel",
    si: "ඉඩම එක් කිරීමේ පුවරුව විවෘත කිරීම",
    ta: "நிலம் சேர்க்கும் பலகத்தைத் திறத்தல்",
  },
  fill_add_plot_form: {
    en: "Filling Add Plot form",
    si: "ඉඩම එක් කිරීමේ පෝරමය පිරවීම",
    ta: "நிலம் சேர்க்கும் படிவத்தை நிரப்புதல்",
  },
  get_add_plot_state: {
    en: "Checking Add Plot form",
    si: "ඉඩම එක් කිරීමේ පෝරමය පරීක්ෂා කිරීම",
    ta: "நிலம் சேர்க்கும் படிவத்தைச் சரிபார்த்தல்",
  },
  open_upload: {
    en: "Opening plot upload",
    si: "ඉඩම් උඩුගත කිරීම විවෘත කිරීම",
    ta: "நிலப் பதிவேற்றத்தைத் திறத்தல்",
  },
  draft_forest_summary: {
    en: "Preparing Forest Department summary",
    si: "වන සංරක්ෂණ සාරාංශය සැකසීම",
    ta: "வனத்துறை சுருக்கத்தைத் தயாரித்தல்",
  },
  switch_group: {
    en: "Switching supplier group",
    si: "සැපයුම් කණ්ඩායම මාරු කිරීම",
    ta: "விநியோகக் குழுவை மாற்றுதல்",
  },
  load_sample: {
    en: "Loading sample group",
    si: "නියැදි කණ්ඩායම පූරණය කිරීම",
    ta: "மாதிரி குழுவை ஏற்றுதல்",
  },
  print_audit_report: {
    en: "Preparing printable audit report",
    si: "මුද්‍රිත විගණන වාර්තාව සැකසීම",
    ta: "அச்சிடக்கூடிய தணிக்கை அறிக்கையைத் தயாரித்தல்",
  },
  get_form_state: {
    en: "Checking form progress",
    si: "පෝරමයේ ප්‍රගතිය පරීක්ෂා කිරීම",
    ta: "படிவ நிலையைச் சரிபார்த்தல்",
  },
  lookup_village: {
    en: "Looking up village division",
    si: "ග්‍රාම නිලධාරී වසම සෙවීම",
    ta: "கிராம சேவகர் பிரிவைத் தேடுதல்",
  },
  center_map_on_village: {
    en: "Centering map on village",
    si: "ගම මත සිතියම මධ්‍යගත කිරීම",
    ta: "கிராமத்தின் மீது வரைபடத்தை மையப்படுத்துதல்",
  },
  go_to_step: {
    en: "Moving to wizard step",
    si: "ඊළඟ පියවරට යාම",
    ta: "படிக்கு நகர்தல்",
  },
  use_device_location: {
    en: "Reading device GPS",
    si: "උපාංගයේ GPS ලබාගැනීම",
    ta: "சாதன GPS பெறுதல்",
  },
  show_fix_card: {
    en: "Preparing fix steps",
    si: "නිවැරදි කිරීමේ පියවර සැකසීම",
    ta: "சரிசெய்யும் படிகளைத் தயாரித்தல்",
  },
  save_for_later: {
    en: "Saving offline draft",
    si: "නොබැඳි කෙටුම්පත සුරැකීම",
    ta: "ஆஃப்லைன் வரைவைச் சேமித்தல்",
  },
  open_saved_drafts: {
    en: "Opening saved plots",
    si: "සුරැකි ඉඩම් විවෘත කිරීම",
    ta: "சேமித்த நிலங்களைத் திறத்தல்",
  },
  sync_drafts: {
    en: "Uploading saved plots",
    si: "සුරැකි ඉඩම් උඩුගත කිරීම",
    ta: "சேமித்த நிலங்களைப் பதிவேற்றுதல்",
  },
  clear_drafts: {
    en: "Clearing saved plots",
    si: "සුරැකි ඉඩම් මැකීම",
    ta: "சேமித்த நிலங்களை அழித்தல்",
  },
  load_draft: {
    en: "Loading saved plot",
    si: "සුරැකි ඉඩම පූරණය කිරීම",
    ta: "சேமித்த நிலத்தை ஏற்றுதல்",
  },
  clear_map: {
    en: "Clearing map marker",
    si: "සිතියම් සලකුණ මැකීම",
    ta: "வரைபடக் குறியை அழித்தல்",
  },
  reset_papers: {
    en: "Clearing paper details",
    si: "ලියකියවිලි විස්තර මැකීම",
    ta: "ஆவண விவரங்களை அழித்தல்",
  },
  check_another_plot: {
    en: "Starting a new plot check",
    si: "නව ඉඩම් පරීක්ෂාවක් ඇරඹීම",
    ta: "புதிய நிலச் சரிபார்ப்பைத் தொடங்குதல்",
  },
  create_group: {
    en: "Preparing new supplier group",
    si: "නව සැපයුම් කණ්ඩායම සැකසීම",
    ta: "புதிய விநியோகக் குழுவைத் தயாரித்தல்",
  },
  rename_group: {
    en: "Preparing group rename",
    si: "කණ්ඩායම් නම වෙනස් කිරීම සැකසීම",
    ta: "குழுப் பெயர் மாற்றத்தைத் தயாரித்தல்",
  },
  add_plot: {
    en: "Preparing plot addition",
    si: "ඉඩම එක් කිරීම සැකසීම",
    ta: "நிலம் சேர்த்தலைத் தயாரித்தல்",
  },
  remove_plot: {
    en: "Preparing plot removal",
    si: "ඉඩම ඉවත් කිරීම සැකසීම",
    ta: "நிலம் நீக்கத்தைத் தயாரித்தல்",
  },
  delete_group: {
    en: "Preparing draft group deletion",
    si: "කෙටුම්පත් කණ්ඩායම මැකීම සැකසීම",
    ta: "வரைவுக் குழு நீக்கத்தைத் தயாரித்தல்",
  },
  reset_workspace: {
    en: "Preparing workspace draft reset",
    si: "කෙටුම්පත් කවුළුව යළි සැකසීම",
    ta: "பணியிட வரைவு மீட்டமைப்பைத் தயாரித்தல்",
  },
  import_plots_from_files: {
    en: "Parsing attached plot files",
    si: "අමුණා ඇති ඉඩම් ගොනු කියවීම",
    ta: "இணைக்கப்பட்ட நிலக் கோப்புகளைப் படித்தல்",
  },
  read_attachments: {
    en: "Reading attached photos and documents",
    si: "අමුණා ඇති ඡායාරූප සහ ලේඛන කියවීම",
    ta: "இணைக்கப்பட்ட படங்கள் மற்றும் ஆவணங்களைப் படித்தல்",
  },
  draft_plots_from_list: {
    en: "Preparing extracted plots for review",
    si: "උපුටා ගත් ඉඩම් සමාලෝචනය සඳහා සැකසීම",
    ta: "பிரித்தெடுக்கப்பட்ட நிலங்களை மதிப்பாய்வுக்குத் தயாரித்தல்",
  },
  start_boundary_walk: {
    en: "Starting GPS boundary walk",
    si: "GPS මායිම් ඇවිදීමේ මාදිලිය ඇරඹීම",
    ta: "GPS எல்லை நடை முறையைத் தொடங்குதல்",
  },
};

const BLOCK_CODE_LABELS: Record<string, LocalizedLabels> = {
  BLOCK_GPS_INVENTION: {
    en: "Cannot invent or guess GPS coordinates",
    si: "GPS ඛණ්ඩාංක අනුමාන කර නිර්මාණය කළ නොහැක",
    ta: "GPS ஆயத்தொலைவுகளை ஊகித்து உருவாக்க முடியாது",
  },
  BLOCK_VERDICT_SOFTENING: {
    en: "Cannot change a rule-based verdict",
    si: "නීති මත පදනම් වූ තීරණය වෙනස් කළ නොහැක",
    ta: "விதி அடிப்படையிலான தீர்ப்பை மாற்ற முடியாது",
  },
  BLOCK_SIGNOFF_EXPORT: {
    en: "Human officer review is required for sign-off and EU export",
    si: "අත්සන් කිරීම සහ යුරෝපීය අපනයනය සඳහා නිලධාරි සමාලෝචනය අවශ්‍යයි",
    ta: "கையொப்பம் மற்றும் ஐரோப்பிய ஏற்றுமதிக்கு அதிகாரி மதிப்பாய்வு தேவை",
  },
};

export function humanizeIdentifier(raw: string): string {
  const cleaned = (raw || "")
    .trim()
    .replace(/^CASE_\d+_/, "")
    .replace(/^BLOCK_/, "")
    .replace(/_/g, " ")
    .toLowerCase();
  if (!cleaned) return "Check detail";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function getRuleLabel(ruleId: string, lang: LanguageCode = "en"): string {
  const entry = RULE_LABELS[ruleId];
  if (entry) {
    return entry[lang] ?? entry.en;
  }
  return humanizeIdentifier(ruleId);
}

export function getToolLabel(toolName: string, lang: LanguageCode = "en"): string {
  const entry = TOOL_LABELS[toolName];
  if (entry) {
    return entry[lang] ?? entry.en;
  }
  return humanizeIdentifier(toolName);
}

export function getBlockCodeLabel(
  blockCode: string,
  lang: LanguageCode = "en",
): string {
  const entry = BLOCK_CODE_LABELS[blockCode];
  if (entry) {
    return entry[lang] ?? entry.en;
  }
  return humanizeIdentifier(blockCode);
}
