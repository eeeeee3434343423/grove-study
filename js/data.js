import { createDefaultCardSrs, createDefaultMapSrs, SRS_INTERVALS } from './srs.js';

export const THEMES = [
  {
    id: 'cream-orange',
    name: 'Cream & Orange',
    desc: 'Warm paper canvas with signature terracotta orange accents.',
    swatches: ['#FAF8F4', '#FFFFFF', '#DE5B10', '#2B2A28'],
  },
  {
    id: 'blue-cream',
    name: 'Light Blue & Cream',
    desc: 'Calm ivory study paper paired with crisp coastal sky blue.',
    swatches: ['#FAF8F3', '#E9F2FD', '#2B72C9', '#1E293B'],
  },
  {
    id: 'light',
    name: 'Light Mode',
    desc: 'Clean minimalist alabaster studio with crisp neutral slate.',
    swatches: ['#F8FAFC', '#FFFFFF', '#334155', '#0F172A'],
  },
  {
    id: 'dark',
    name: 'Dark Mode',
    desc: 'Low-glare charcoal slate designed for late-night study sessions.',
    swatches: ['#14161A', '#1E2128', '#EA7632', '#F3F2EE'],
  },
  {
    id: 'blue-black',
    name: 'Light Blue & Black',
    desc: 'Deep obsidian black surfaces accented with luminous sky blue.',
    swatches: ['#090C12', '#131926', '#56B4FF', '#E8F3FF'],
  },
  {
    id: 'orange-black',
    name: 'Orange & Black',
    desc: 'High-contrast carbon black studio lit by vivid burnt orange.',
    swatches: ['#0A0909', '#161413', '#FF6B1A', '#FAF5F0'],
  },
];

export const BRANCH_COLORS = {
  sage: {
    id: 'sage',
    label: 'Sage',
    branchBg: '#D4E1C5',
    branchBorder: '#97AE7F',
    leafBg: '#EDF3E5',
    leafBorder: '#A9BC93',
    line: '#7E9963',
    dot: '#7E9963',
    darkBranchBg: '#273524',
    darkBranchBorder: '#587849',
    darkLeafBg: '#1D271B',
    darkLeafBorder: '#47613B',
  },
  sky: {
    id: 'sky',
    label: 'Sky',
    branchBg: '#C8DAEC',
    branchBorder: '#89ACD1',
    leafBg: '#E6EFF8',
    leafBorder: '#9AB8D6',
    line: '#6A94BE',
    dot: '#6A94BE',
    darkBranchBg: '#1E2E3F',
    darkBranchBorder: '#4E7AA8',
    darkLeafBg: '#172330',
    darkLeafBorder: '#3F658C',
  },
  amber: {
    id: 'amber',
    label: 'Amber',
    branchBg: '#FCE1B3',
    branchBorder: '#DEB062',
    leafBg: '#FEF4E2',
    leafBorder: '#E2BD7C',
    line: '#D49E46',
    dot: '#D49E46',
    darkBranchBg: '#3A2E1A',
    darkBranchBorder: '#A67A32',
    darkLeafBg: '#2A2113',
    darkLeafBorder: '#856228',
  },
  lavender: {
    id: 'lavender',
    label: 'Lavender',
    branchBg: '#DCCFE8',
    branchBorder: '#A690BA',
    leafBg: '#EFEAF5',
    leafBorder: '#B7A4C8',
    line: '#8F76A8',
    dot: '#8F76A8',
    darkBranchBg: '#2E2538',
    darkBranchBorder: '#796094',
    darkLeafBg: '#221C2A',
    darkLeafBorder: '#604C76',
  },
  coral: {
    id: 'coral',
    label: 'Coral',
    branchBg: '#F9D4CA',
    branchBorder: '#DB927F',
    leafBg: '#FDF0EC',
    leafBorder: '#E4A899',
    line: '#CE7661',
    dot: '#CE7661',
    darkBranchBg: '#3B231E',
    darkBranchBorder: '#A85C4C',
    darkLeafBg: '#2B1A17',
    darkLeafBorder: '#87493C',
  },
  teal: {
    id: 'teal',
    label: 'Teal',
    branchBg: '#C7E6E0',
    branchBorder: '#7CB6AC',
    leafBg: '#E7F5F2',
    leafBorder: '#94C6BD',
    line: '#59A095',
    dot: '#59A095',
    darkBranchBg: '#1C3532',
    darkBranchBorder: '#4A8C83',
    darkLeafBg: '#152725',
    darkLeafBorder: '#3B7069',
  },
};

export const BRANCH_COLOR_ORDER = ['sage', 'amber', 'sky', 'lavender', 'coral', 'teal'];

export const FOLDER_COLORS = [
  { id: 'terracotta', hex: '#DE5B10', label: 'Terracotta' },
  { id: 'sage', hex: '#6D8C54', label: 'Sage' },
  { id: 'sky', hex: '#3B82C4', label: 'Sky' },
  { id: 'lavender', hex: '#8669A3', label: 'Lavender' },
  { id: 'amber', hex: '#C78A28', label: 'Amber' },
  { id: 'teal', hex: '#448F84', label: 'Teal' },
];

export const MASTERY_LEVELS = {
  new: { id: 'new', label: 'Not started', short: 'New', color: '#8A8175', bg: '#F2EFEA' },
  learning: { id: 'learning', label: 'Learning', short: 'Learning', color: '#B86E14', bg: '#FDF0DB' },
  reviewing: { id: 'reviewing', label: 'Reviewing', short: 'Reviewing', color: '#2F6DA4', bg: '#E5F0FA' },
  mastered: { id: 'mastered', label: 'Mastered', short: 'Mastered', color: '#1F7A52', bg: '#E1F4EA' },
};

export const MAP_TEMPLATES = [
  {
    id: 'blank',
    name: 'Blank Study Map',
    desc: 'Start with a clean central topic and two balanced starter branches.',
    build: (title) => ({
      rootId: 'n-root',
      nodes: {
        'n-root': makeNode('n-root', null, title, {
          definition: `Core study overview for ${title}.`,
          children: ['n-1', 'n-2'],
        }),
        'n-1': makeNode('n-1', 'n-root', 'Key Concepts', {
          side: 'left',
          color: 'sage',
          definition: 'Main principles, terms, and ideas to master.',
          children: [],
        }),
        'n-2': makeNode('n-2', 'n-root', 'Examples & Practice', {
          side: 'right',
          color: 'amber',
          definition: 'Concrete examples, applications, and test questions.',
          children: [],
        }),
      },
    }),
  },
  {
    id: 'vocabulary',
    name: 'Vocabulary & Definitions Web',
    desc: 'Organize key terms, root words, synonyms, and usage examples.',
    build: (title) => ({
      rootId: 'n-root',
      nodes: {
        'n-root': makeNode('n-root', null, title, {
          definition: `Vocabulary cluster centered on ${title}.`,
          children: ['n-1', 'n-2', 'n-3', 'n-4'],
        }),
        'n-1': makeNode('n-1', 'n-root', 'Core Terms', { side: 'left', color: 'sage', children: ['n-1a'] }),
        'n-1a': makeNode('n-1a', 'n-1', 'Term 1', { definition: 'Add definition or click Dictionary / AI Explain.' }),
        'n-2': makeNode('n-2', 'n-root', 'Etymology & Roots', { side: 'left', color: 'sky', children: [] }),
        'n-3': makeNode('n-3', 'n-root', 'Context & Examples', { side: 'right', color: 'amber', children: [] }),
        'n-4': makeNode('n-4', 'n-root', 'Common Confusions', { side: 'right', color: 'lavender', children: [] }),
      },
    }),
  },
  {
    id: 'cause-effect',
    name: 'Cause & Effect Analysis',
    desc: 'Great for History, Science, Economics, and Literature essays.',
    build: (title) => ({
      rootId: 'n-root',
      nodes: {
        'n-root': makeNode('n-root', null, title, {
          definition: `Cause-and-effect breakdown of ${title}.`,
          children: ['n-1', 'n-2', 'n-3', 'n-4'],
        }),
        'n-1': makeNode('n-1', 'n-root', 'Root Causes', { side: 'left', color: 'sage', children: [] }),
        'n-2': makeNode('n-2', 'n-root', 'Catalysts & Events', { side: 'left', color: 'sky', children: [] }),
        'n-3': makeNode('n-3', 'n-root', 'Immediate Effects', { side: 'right', color: 'amber', children: [] }),
        'n-4': makeNode('n-4', 'n-root', 'Long-Term Legacy', { side: 'right', color: 'lavender', children: [] }),
      },
    }),
  },
  {
    id: 'exam-prep',
    name: 'Exam Cram Sheet',
    desc: 'Break a chapter into formulas/facts, big ideas, pitfalls, and practice.',
    build: (title) => ({
      rootId: 'n-root',
      nodes: {
        'n-root': makeNode('n-root', null, title, {
          definition: `Exam review blueprint for ${title}.`,
          children: ['n-1', 'n-2', 'n-3', 'n-4'],
        }),
        'n-1': makeNode('n-1', 'n-root', 'Must-Know Definitions', { side: 'left', color: 'sage', children: [] }),
        'n-2': makeNode('n-2', 'n-root', 'Key Processes / Formulas', { side: 'left', color: 'sky', children: [] }),
        'n-3': makeNode('n-3', 'n-root', 'Common Traps', { side: 'right', color: 'coral', children: [] }),
        'n-4': makeNode('n-4', 'n-root', 'Essay / Free-Response Hooks', { side: 'right', color: 'amber', children: [] }),
      },
    }),
  },
];

export function makeNode(id, parentId, title, extra = {}) {
  return {
    id,
    parentId,
    title,
    definition: extra.definition || '',
    partOfSpeech: extra.partOfSpeech || '',
    phonetic: extra.phonetic || '',
    notes: extra.notes || '',
    example: extra.example || '',
    mnemonic: extra.mnemonic || '',
    question: extra.question || '',
    answer: extra.answer || '',
    source: extra.source || '',
    mastery: extra.mastery || 'new',
    srs: extra.srs || createDefaultCardSrs({ dueNow: true }),
    side: extra.side || null,
    color: extra.color || null,
    collapsed: Boolean(extra.collapsed),
    dx: extra.dx || 0,
    dy: extra.dy || 0,
    children: extra.children || [],
  };
}

export function createInitialData() {
  const now = new Date().toISOString();

  const folders = [
    { id: 'folder-apush', name: 'AP U.S. History', color: '#DE5B10', expanded: true },
    { id: 'folder-physics', name: 'Physics', color: '#3B82C4', expanded: true },
    { id: 'folder-learning', name: 'Learning', color: '#6D8C54', expanded: true },
    { id: 'folder-bio', name: 'Biology', color: '#448F84', expanded: false },
  ];

  const maps = {
    'map-industrial': {
      id: 'map-industrial',
      folderId: 'folder-apush',
      title: 'Industrial capitalism',
      subjectNote: 'APUSH Period 6 (1865–1898) — Gilded Age economic transformation',
      status: 'active', // 'active' | 'mastered' | 'retired'
      archivedAt: null,
      confidence: 0,
      reflection: '',
      srs: createDefaultMapSrs({
        enabled: true,
        stageIndex: 1,
        offsetMs: -20 * 60 * 1000, // Due now for in-app reminder demo
        passedSessions: 1,
      }),
      createdAt: now,
      updatedAt: now,
      rootId: 'ic-root',
      selectedNodeId: 'ic-vert',
      nodes: {
        'ic-root': makeNode('ic-root', null, 'Industrial capitalism', {
          definition:
            'An economic system emerging during the Second Industrial Revolution (1865–1900) characterized by large-scale mechanized manufacturing, corporate consolidation, wage labor, and national markets linked by railroads.',
          notes: 'Key APUSH Period 6 theme: rapid GDP growth paired with stark wealth inequality and labor unrest.',
          example: 'Rise of Carnegie Steel, Standard Oil, and transcontinental rail networks.',
          mnemonic: 'T-L-B-G: Tech, Labor, Big business, Government.',
          mastery: 'reviewing',
          children: ['ic-tech', 'ic-labor', 'ic-biz', 'ic-gov'],
        }),
        'ic-tech': makeNode('ic-tech', 'ic-root', 'Technology', {
          side: 'left',
          color: 'sage',
          definition: 'Breakthrough innovations in steelmaking, transportation, and communication that lowered production costs and enabled mass distribution.',
          notes: 'Also includes telegraph, telephone (Bell), incandescent bulb (Edison), and mechanized factory floors.',
          mastery: 'mastered',
          children: ['ic-bessemer', 'ic-railroads'],
        }),
        'ic-bessemer': makeNode('ic-bessemer', 'ic-tech', 'Bessemer process', {
          definition:
            'An inexpensive industrial method for mass-producing high-strength steel by blowing air through molten pig iron to remove carbon and impurities.',
          partOfSpeech: 'historical process',
          notes: 'Patented in 1856 by Henry Bessemer and scaled in the U.S. by Andrew Carnegie.',
          example: 'Made skyscrapers, suspension bridges (Brooklyn Bridge), and durable steel rails affordable.',
          mnemonic: 'Bessemer = Blast air to Build Big steel.',
          question: 'How did the Bessemer process transform both transportation and urban architecture?',
          answer: 'By slashing the cost of strong steel, it enabled longer-lasting railroad tracks, steel bridges, and the first steel-frame skyscrapers.',
          mastery: 'mastered',
        }),
        'ic-railroads': makeNode('ic-railroads', 'ic-tech', 'Railroads', {
          definition:
            'The first modern big business in the United States, creating an integrated national market for raw materials and finished goods while introducing standardized time zones.',
          notes: 'Stimulated demand for steel, coal, timber, and corporate management structures.',
          example: 'Completion of the First Transcontinental Railroad at Promontory Summit, Utah (1869).',
          mnemonic: 'Rails = National Market + Time Zones + First Big Business.',
          mastery: 'mastered',
        }),
        'ic-labor': makeNode('ic-labor', 'ic-root', 'Labor', {
          side: 'left',
          color: 'sky',
          definition:
            'Organized efforts by industrial wage workers to secure safer workplaces, 8-hour workdays, higher wages, and collective bargaining rights.',
          notes: 'Major strikes included the Great Railroad Strike (1877), Haymarket (1886), Homestead (1892), and Pullman (1894).',
          mastery: 'learning',
          children: ['ic-knights', 'ic-afl'],
        }),
        'ic-knights': makeNode('ic-knights', 'ic-labor', 'Knights of Labor', {
          definition:
            'An inclusive national labor union founded in 1869 (led by Terence Powderly) that welcomed skilled and unskilled workers, women, and African Americans to push for broad social reforms.',
          notes: 'Advocated an 8-hour workday, abolition of child labor, and worker cooperatives; declined rapidly after being unfairly linked to the 1886 Haymarket Square bombing.',
          example: 'Peaked around 700,000 members in 1886 before collapsing in the 1890s.',
          mnemonic: 'Knights = Kind to ALL (skilled + unskilled) — felled by Haymarket.',
          question: 'Why did the Knights of Labor decline rapidly after 1886?',
          answer: 'Public backlash after the Haymarket Square riot associated the broad, loosely organized union with radicalism and violence.',
          mastery: 'learning',
        }),
        'ic-afl': makeNode('ic-afl', 'ic-labor', 'AFL', {
          definition:
            'American Federation of Labor (founded 1886 by Samuel Gompers): a federation of craft unions representing skilled workers focused on "bread-and-butter" goals—higher wages, shorter hours, and better conditions.',
          partOfSpeech: 'acronym / organization',
          notes: 'Avoided broad utopian politics; used strikes and collective bargaining pragmatically.',
          example: 'Cigar makers, carpenters, and machinists negotiating directly with employers.',
          mnemonic: 'AFL = A Focused League (Skilled workers + Bread-and-Butter pay).',
          mastery: 'reviewing',
        }),
        'ic-biz': makeNode('ic-biz', 'ic-root', 'Big business', {
          side: 'right',
          color: 'amber',
          definition:
            'Corporate consolidation via trusts, holding companies, and monopolies designed to maximize economies of scale and reduce cutthroat competition.',
          notes: 'Industrialists were debated as "Captains of Industry" (innovators/philanthropists) vs. "Robber Barons" (ruthless monopolists).',
          mastery: 'reviewing',
          children: ['ic-vert', 'ic-horiz'],
        }),
        'ic-vert': makeNode('ic-vert', 'ic-biz', 'Vertical integration', {
          definition:
            'A corporate strategy in which a single company owns and controls every stage of its supply chain—from raw materials and transport to manufacturing and final distribution.',
          partOfSpeech: 'economics / business term',
          notes: 'Eliminates middlemen fees, protects against supply bottlenecks, and drives down unit costs.',
          example: 'Andrew Carnegie’s Carnegie Steel owned iron ore mines, Great Lakes freighters, railroads, and steel mills.',
          mnemonic: 'Vertical = Top-to-Bottom supply chain (Carnegie Steel).',
          question: 'How does vertical integration differ from horizontal integration?',
          answer: 'Vertical integration acquires different steps of the supply chain (mines, mills, shipping), while horizontal integration buys out direct competitors at the same stage.',
          mastery: 'mastered',
        }),
        'ic-horiz': makeNode('ic-horiz', 'ic-biz', 'Horizontal integration', {
          definition:
            'A corporate strategy of acquiring or merging with direct competitors operating at the same stage of production to dominate market share and control pricing.',
          partOfSpeech: 'economics / business term',
          notes: 'Often structured via trusts to skirt early state anti-monopoly laws.',
          example: 'John D. Rockefeller’s Standard Oil controlled ~90% of U.S. oil refining capacity.',
          mnemonic: 'Horizontal = Across the Horizon, buying rivals side-by-side (Rockefeller).',
          mastery: 'reviewing',
        }),
        'ic-gov': makeNode('ic-gov', 'ic-root', 'Government', {
          side: 'right',
          color: 'lavender',
          definition:
            'Federal and state policies during the Gilded Age that combined laissez-faire rhetoric toward regulation with active subsidies, tariffs, and pro-business court rulings.',
          notes: 'Early regulatory attempts like the Interstate Commerce Act (1887) and Sherman Antitrust Act (1890) were initially weakly enforced.',
          mastery: 'new',
          children: ['ic-tariffs', 'ic-grants'],
        }),
        'ic-tariffs': makeNode('ic-tariffs', 'ic-gov', 'Protective tariffs', {
          definition:
            'Taxes imposed on imported foreign goods to make them more expensive than domestically manufactured products, shielding U.S. industries from foreign competition.',
          partOfSpeech: 'economic policy',
          notes: 'Strongly favored by northern industrialists and Republicans; opposed by farmers who paid more for equipment and faced retaliatory foreign tariffs.',
          example: 'McKinley Tariff of 1890 raised average import duties to nearly 50%.',
          mnemonic: 'Protective Tariff = Price shield for Domestic factories.',
          mastery: 'new',
        }),
        'ic-grants': makeNode('ic-grants', 'ic-gov', 'Railroad land grants', {
          definition:
            'Vast tracts of public land and low-interest federal loans awarded by Congress to private railroad companies to finance western railway construction.',
          notes: 'Pacific Railway Acts (1862, 1864) granted alternating checkerboard square-mile sections alongside tracks, accelerating western settlement and displacing Indigenous peoples.',
          example: 'Union Pacific and Central Pacific received millions of acres of federal land.',
          mnemonic: 'Land Grants = Free federal checkerboard land to lay western tracks.',
          mastery: 'new',
        }),
      },
    },

    'map-immigration': {
      id: 'map-immigration',
      folderId: 'folder-apush',
      title: 'Immigration',
      subjectNote: 'APUSH Period 6 — "New Immigrants", Urbanization & Nativism',
      status: 'active',
      archivedAt: null,
      confidence: 0,
      reflection: '',
      srs: createDefaultMapSrs({
        enabled: true,
        stageIndex: 2,
        offsetMs: 18 * 3600 * 1000,
        passedSessions: 2,
      }),
      createdAt: now,
      updatedAt: now,
      rootId: 'im-root',
      selectedNodeId: 'im-root',
      nodes: {
        'im-root': makeNode('im-root', null, 'Immigration', {
          definition: 'Mass arrival of ~20+ million immigrants to the U.S. between 1870 and 1920, reshaping industrial cities, culture, and politics.',
          children: ['im-push', 'im-entry', 'im-life', 'im-react'],
        }),
        'im-push': makeNode('im-push', 'im-root', 'Push & Pull Factors', {
          side: 'left',
          color: 'sage',
          definition: 'Conditions driving people away from homelands (push) and opportunities drawing them to the U.S. (pull).',
          children: ['im-push-1', 'im-pull-1'],
        }),
        'im-push-1': makeNode('im-push-1', 'im-push', 'Persecution & Poverty', {
          definition: 'Pogroms against Eastern European Jews, land shortages in Southern Italy, and political turmoil.',
          mastery: 'mastered',
        }),
        'im-pull-1': makeNode('im-pull-1', 'im-push', 'Industrial Jobs', {
          definition: 'High demand for unskilled factory, mining, and construction labor in booming American cities.',
          mastery: 'mastered',
        }),
        'im-entry': makeNode('im-entry', 'im-root', 'Ports of Entry', {
          side: 'left',
          color: 'sky',
          definition: 'Federal immigration inspection stations processing arrivals on the East and West coasts.',
          children: ['im-ellis', 'im-angel'],
        }),
        'im-ellis': makeNode('im-ellis', 'im-entry', 'Ellis Island', {
          definition: 'Primary East Coast immigration station in New York Harbor (opened 1892) processing primarily European arrivals in hours.',
          mastery: 'reviewing',
        }),
        'im-angel': makeNode('im-angel', 'im-entry', 'Angel Island', {
          definition: 'West Coast station in San Francisco Bay (opened 1910) where Asian immigrants faced lengthy interrogations and detention under exclusion laws.',
          mastery: 'learning',
        }),
        'im-life': makeNode('im-life', 'im-root', 'Urban Life', {
          side: 'right',
          color: 'amber',
          definition: 'Dense ethnic neighborhoods, tenement housing, and mutual-aid institutions in industrial cities.',
          children: ['im-hull', 'im-tenement'],
        }),
        'im-hull': makeNode('im-hull', 'im-life', 'Settlement Houses', {
          definition: 'Community centers like Jane Addams’s Hull House in Chicago offering English classes, childcare, and healthcare to immigrant families.',
          mastery: 'reviewing',
        }),
        'im-tenement': makeNode('im-tenement', 'im-life', 'Tenements', {
          definition: 'Overcrowded, poorly ventilated urban apartment buildings documented by reformer Jacob Riis in "How the Other Half Lives".',
          mastery: 'new',
        }),
        'im-react': makeNode('im-react', 'im-root', 'Nativism', {
          side: 'right',
          color: 'lavender',
          definition: 'Political and social hostility toward immigrants fueled by job competition, religious prejudice, and racial pseudoscience.',
          children: ['im-cea'],
        }),
        'im-cea': makeNode('im-cea', 'im-react', 'Chinese Exclusion Act', {
          definition: '1882 federal law banning Chinese laborers from immigrating to the United States—the first major U.S. law restricting immigration by nationality.',
          mastery: 'mastered',
        }),
      },
    },

    'map-momentum': {
      id: 'map-momentum',
      folderId: 'folder-physics',
      title: 'Momentum',
      subjectNote: 'Classical Mechanics — Linear Momentum, Impulse & Collisions',
      status: 'active',
      archivedAt: null,
      confidence: 0,
      reflection: '',
      srs: createDefaultMapSrs({
        enabled: true,
        stageIndex: 0,
        offsetMs: -5 * 60 * 1000, // Due now
        passedSessions: 0,
      }),
      createdAt: now,
      updatedAt: now,
      rootId: 'ph-root',
      selectedNodeId: 'ph-root',
      nodes: {
        'ph-root': makeNode('ph-root', null, 'Momentum', {
          definition: 'A vector quantity describing the "quantity of motion" of an object, defined as the product of mass and velocity: p = m·v (units: kg·m/s).',
          example: 'A 2 kg ball moving east at 5 m/s has p = 10 kg·m/s east.',
          children: ['ph-impulse', 'ph-conserv', 'ph-elastic', 'ph-inelastic'],
        }),
        'ph-impulse': makeNode('ph-impulse', 'ph-root', 'Impulse', {
          side: 'left',
          color: 'sky',
          definition: 'The change in an object’s momentum caused by a net force acting over a time interval: J = F_avg · Δt = Δp.',
          example: 'Car airbags increase collision time Δt so the average impact force F_avg drops dramatically.',
          mnemonic: 'Area under Force-vs-Time graph = Impulse = Δp.',
          mastery: 'mastered',
          children: ['ph-ft'],
        }),
        'ph-ft': makeNode('ph-ft', 'ph-impulse', 'F·Δt = m·Δv', {
          definition: 'Impulse-Momentum Theorem linking force and contact duration directly to velocity change.',
          mastery: 'mastered',
        }),
        'ph-conserv': makeNode('ph-conserv', 'ph-root', 'Conservation Law', {
          side: 'left',
          color: 'sage',
          definition: 'In an isolated system with zero net external force, total linear momentum before an interaction equals total momentum afterward: Σp_initial = Σp_final.',
          example: 'Two ice skaters pushing off each other move in opposite directions with equal and opposite momenta.',
          mastery: 'reviewing',
          children: ['ph-isolated'],
        }),
        'ph-isolated': makeNode('ph-isolated', 'ph-conserv', 'Isolated System', {
          definition: 'A group of interacting objects where external impulses (like friction or gravity along the axis of motion) sum to zero.',
          mastery: 'reviewing',
        }),
        'ph-elastic': makeNode('ph-elastic', 'ph-root', 'Elastic Collisions', {
          side: 'right',
          color: 'amber',
          definition: 'Collisions in which BOTH total momentum AND total kinetic energy are conserved; objects bounce apart cleanly without permanent deformation.',
          example: 'Billiard balls clacking cleanly or gas molecules bouncing.',
          mastery: 'learning',
          children: ['ph-ke'],
        }),
        'ph-ke': makeNode('ph-ke', 'ph-elastic', 'KE Conserved', {
          definition: '½m₁v₁² + ½m₂v₂² remains constant before and after impact.',
          mastery: 'learning',
        }),
        'ph-inelastic': makeNode('ph-inelastic', 'ph-root', 'Inelastic Collisions', {
          side: 'right',
          color: 'lavender',
          definition: 'Collisions where momentum is conserved, but kinetic energy is partially transformed into heat, sound, or deformation.',
          example: 'Two clay balls sticking together (perfectly inelastic: shared final velocity v_f).',
          mastery: 'new',
          children: ['ph-stick'],
        }),
        'ph-stick': makeNode('ph-stick', 'ph-inelastic', 'Perfectly Inelastic', {
          definition: 'Objects stick together after impact: m₁v₁ + m₂v₂ = (m₁ + m₂)·v_f.',
          mastery: 'new',
        }),
      },
    },

    'map-memory': {
      id: 'map-memory',
      folderId: 'folder-learning',
      title: 'Memory techniques',
      subjectNote: 'Evidence-based study science for long-term retention',
      status: 'mastered',
      archivedAt: now,
      confidence: 5,
      reflection: 'Passed 4 spaced reviews over 2 weeks — Active Recall + Feynman explanations feel automatic.',
      srs: createDefaultMapSrs({
        enabled: true,
        stageIndex: 5,
        offsetMs: SRS_INTERVALS[5].ms,
        passedSessions: 4,
      }),
      createdAt: now,
      updatedAt: now,
      rootId: 'me-root',
      selectedNodeId: 'me-root',
      nodes: {
        'me-root': makeNode('me-root', null, 'Memory techniques', {
          definition: 'Cognitive strategies grounded in neuroscience that strengthen neural retrieval pathways far better than passive rereading or highlighting.',
          mastery: 'mastered',
          children: ['me-retrieval', 'me-spacing', 'me-encoding', 'me-explain'],
        }),
        'me-retrieval': makeNode('me-retrieval', 'me-root', 'Active Recall', {
          side: 'left',
          color: 'sage',
          definition: 'Actively pulling information out of memory (via flashcards, blank-page blurts, or self-quizzing) instead of passively rereading notes.',
          mnemonic: 'Struggling to remember IS the workout that builds memory.',
          mastery: 'mastered',
          children: ['me-blurt'],
        }),
        'me-blurt': makeNode('me-blurt', 'me-retrieval', 'Blind Recall Mode', {
          definition: 'Hide leaf concepts on your map and recite every definition before clicking to reveal.',
          mastery: 'mastered',
        }),
        'me-spacing': makeNode('me-spacing', 'me-root', 'Spaced Repetition', {
          side: 'left',
          color: 'sky',
          definition: 'Reviewing material at expanding intervals (1h → 3h → 1d → 3d → 7d → 30d → 2mo) right before you are about to forget it.',
          mastery: 'mastered',
          children: ['me-forgetting'],
        }),
        'me-forgetting': makeNode('me-forgetting', 'me-spacing', 'Forgetting Curve', {
          definition: 'Hermann Ebbinghaus’s curve showing memory decays rapidly without timed review—and flattens dramatically with each spaced recall.',
          mastery: 'mastered',
        }),
        'me-encoding': makeNode('me-encoding', 'me-root', 'Visual Encoding', {
          side: 'right',
          color: 'amber',
          definition: 'Connecting abstract facts to spatial layouts, vivid imagery, and color-coded hierarchies.',
          mastery: 'mastered',
          children: ['me-loci'],
        }),
        'me-loci': makeNode('me-loci', 'me-encoding', 'Method of Loci', {
          definition: 'A "memory palace" technique placing facts along rooms of a familiar physical route so spatial memory retrieves them effortlessly.',
          mastery: 'mastered',
        }),
        'me-explain': makeNode('me-explain', 'me-root', 'Feynman Technique', {
          side: 'right',
          color: 'lavender',
          definition: 'Testing true understanding by explaining a concept in plain, jargon-free language as if teaching a 12-year-old, then patching every gap you hit.',
          mastery: 'mastered',
          children: ['me-analogies'],
        }),
        'me-analogies': makeNode('me-analogies', 'me-explain', 'Simple Analogies', {
          definition: 'Bridging unfamiliar concepts to everyday mental models you already know deeply.',
          mastery: 'mastered',
        }),
      },
    },

    'map-respiration': {
      id: 'map-respiration',
      folderId: 'folder-bio',
      title: 'Cellular respiration',
      subjectNote: 'AP Biology — Converting glucose into usable cellular ATP',
      status: 'active',
      archivedAt: null,
      confidence: 0,
      reflection: '',
      srs: createDefaultMapSrs({
        enabled: false,
        stageIndex: 0,
        offsetMs: SRS_INTERVALS[0].ms,
        passedSessions: 0,
      }),
      createdAt: now,
      updatedAt: now,
      rootId: 'bio-root',
      selectedNodeId: 'bio-root',
      nodes: {
        'bio-root': makeNode('bio-root', null, 'Cellular respiration', {
          definition: 'Metabolic pathway converting chemical energy in glucose (C₆H₁₂O₆) and oxygen into ATP, water, and CO₂.',
          children: ['bio-glyc', 'bio-krebs', 'bio-etc'],
        }),
        'bio-glyc': makeNode('bio-glyc', 'bio-root', 'Glycolysis', {
          side: 'left',
          color: 'sage',
          definition: 'Anaerobic splitting of 1 glucose (6C) into 2 pyruvate (3C) molecules inside the cytoplasm, yielding 2 net ATP and 2 NADH.',
          mastery: 'mastered',
        }),
        'bio-krebs': makeNode('bio-krebs', 'bio-root', 'Krebs Cycle', {
          side: 'right',
          color: 'amber',
          definition: 'Citric acid cycle in the mitochondrial matrix oxidizing acetyl-CoA to release CO₂ and load electron carriers (NADH, FADH₂) + 2 ATP.',
          mastery: 'learning',
        }),
        'bio-etc': makeNode('bio-etc', 'bio-root', 'Electron Transport Chain', {
          side: 'right',
          color: 'teal',
          definition: 'Inner mitochondrial membrane protein complexes using NADH/FADH₂ electrons to pump H⁺ ions and power ATP synthase (~28–34 ATP).',
          mastery: 'new',
        }),
      },
    },
  };

  // Sample imported custom flashcard deck so users see document-labeled decks right away
  const customDecks = {
    'deck-sample-doc': {
      id: 'deck-sample-doc',
      name: 'Gilded Age Exam Pack',
      sourceFile: 'gilded-age-notes.txt',
      createdAt: now,
      updatedAt: now,
      labels: ['Key Terms', 'Exam Traps', 'Legislation'],
      cards: [
        {
          id: 'dc-1',
          front: 'Sherman Antitrust Act (1890)',
          back: 'First federal statute aimed at prohibiting monopolies and trusts restraining interstate commerce—though initially used more often against labor unions than corporations.',
          label: 'Legislation',
          example: 'United States v. E.C. Knight Co. (1895) weakened enforcement on manufacturing monopolies.',
          srs: createDefaultCardSrs({ dueNow: true }),
        },
        {
          id: 'dc-2',
          front: 'Gospel of Wealth',
          back: 'Andrew Carnegie’s 1889 essay arguing that wealthy industrialists had a moral duty to distribute surplus riches to fund public institutions like libraries and universities.',
          label: 'Key Terms',
          example: 'Carnegie funded over 2,500 public libraries across the U.S. and abroad.',
          srs: createDefaultCardSrs({ dueNow: true }),
        },
        {
          id: 'dc-3',
          front: 'Social Darwinism',
          back: 'Application of Herbert Spencer’s "survival of the fittest" idea to human society and economics to justify laissez-faire policies and extreme wealth gaps.',
          label: 'Exam Traps',
          example: 'Often contrasted against the Social Gospel movement in APUSH short-answer questions.',
          srs: createDefaultCardSrs({ dueNow: true }),
        },
      ],
    },
  };

  return {
    version: 2,
    activeMapId: 'map-industrial',
    folders,
    maps,
    customDecks,
    missedBank: [], // Missed quiz items for targeted wrong-answer drilling
    settings: {
      theme: 'cream-orange',
      blindRecall: false,
      sidebarCollapsed: false,
      inspectorOpen: false,
      folderFilter: 'active', // 'active' | 'mastered' | 'archive' | 'all'
      remindersEnabled: true,
      pomodoroMinutes: 25,
      defaultQuizTimerMin: 0,
      defaultAnkiTimerMin: 0,
      gradingStrictness: 'balanced',
    },
  };
}
