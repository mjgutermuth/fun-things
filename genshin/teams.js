// See DATA_VERSION in app.js for when this was last checked against the meta.
const TEAMS_DATA = [
  // --- Tier 0 ---
  {
    "name": "Sandrone Stellar-Conduct", "tier": 0, "tags": ["Stellar-Conduct", "Electro", "Cryo"],
    "notes": "New reaction archetype from 7.0. Odette converts Superconduct into the stronger Stellar-Conduct and buffs it further; Yae Miko keeps pace off-field; Qiqi adds Cryo application, healing, and Stellar-Conduct buffs. Nicole is a strong alternative support: her shield stops Sandrone's Charged Attacks from being interrupted, and her team-wide ATK buff helps Sandrone, Yae, and Odette.",
    "roles": [
      { "label": "DPS",     "chars": ["Sandrone"] },
      { "label": "Cryo",    "chars": ["Odette", "Traveler (Cryo)"] },
      { "label": "Electro", "chars": ["Yae Miko", "Mitya", "Fischl"] },
      { "label": "Support", "chars": ["Qiqi", "Nicole", "Valeriy", "Alyosha"] }
    ]
  },
  {
    "name": "Mitya Stellar-Conduct", "tier": 0, "tags": ["Stellar-Conduct", "Electro", "Cryo"],
    "notes": "New in 7.2. Mitya is an Electro catalyst who can carry on-field (hold his Skill) or support off-field (tap it). Valeriy, the 7.2 4-star, shields the active character and buffs Electro damage from off-field, with stronger buffs in Stellar-Conduct teams. Mitya can also run off-field in Sandrone's team as a second Electro after Yae. F2P: Mitya / Cryo Traveler / Valeriy / Alyosha.",
    "roles": [
      { "label": "DPS",     "chars": ["Mitya"] },
      { "label": "Cryo",    "chars": ["Odette", "Traveler (Cryo)"] },
      { "label": "Electro", "chars": ["Yae Miko", "Fischl"] },
      { "label": "Support", "chars": ["Valeriy", "Nicole", "Qiqi", "Alyosha"] }
    ]
  },
  {
    "name": "Vesna Stellar-Swirl", "tier": 0, "tags": ["Stellar-Swirl", "Anemo", "Cryo"],
    "notes": "New in 7.1 — Vesna is the dedicated Stellar-Swirl hypercarry. Odette buffs Stellar DMG, Faruzan (best at C6) shreds Anemo RES and feeds Vesna energy, Vodyanitsa heals and adds Anemo RES shred plus a Stellar-Swirl buff. F2P: Qiqi + Cryo Traveler + Faruzan.",
    "roles": [
      { "label": "DPS",     "chars": ["Vesna"] },
      { "label": "Cryo",    "chars": ["Odette", "Traveler (Cryo)"] },
      { "label": "Anemo",   "chars": ["Faruzan", "Sucrose"] },
      { "label": "Support", "chars": ["Vodyanitsa", "Qiqi", "Alyosha"] }
    ]
  },
  {
    "name": "Mizuki Stellar-Swirl", "tier": 0, "tags": ["Stellar-Swirl", "Cryo", "Anemo"],
    "notes": "New reaction archetype from 7.0 — Odette's Cryo Swirl upgrade. Sucrose's EM buff pushes swirl damage further; Odette and a Cryo applicator are close to mandatory here. 7.1: Vodyanitsa is now the top flex pick (healing + Anemo RES shred + Stellar-Swirl buff).",
    "roles": [
      { "label": "DPS",        "chars": ["Yumemizuki Mizuki"] },
      { "label": "Cryo",       "chars": ["Odette", "Traveler (Cryo)"] },
      { "label": "EM Support", "chars": ["Sucrose", "Kazuha", "Faruzan"] },
      { "label": "Flex",       "chars": ["Vodyanitsa", "Alyosha", "Furina"] }
    ]
  },
  {
    "name": "Mavuika Natlan", "tier": 0, "tags": ["Pyro", "Natlan"],
    "notes": "Citlali provides Cryo shred. Xilonen gives Pyro RES shred and healing.",
    "roles": [
      { "label": "DPS",    "chars": ["Mavuika"] },
      { "label": "Cryo",   "chars": ["Citlali"] },
      { "label": "Natlan", "chars": ["Xilonen", "Chasca", "Kinich", "Mualani", "Ifa"] },
      { "label": "Flex",   "chars": ["Bennett", "Kazuha", "Furina", "Zhongli"] }
    ]
  },
  {
    "name": "Nefer Lunar Bloom", "tier": 0, "tags": ["Lunar Bloom", "Dendro"],
    "notes": "Lauma converts Bloom cores into Lunar Cores; Columbina amplifies all Lunar Reactions. Nilou triggers immediate detonation.",
    "roles": [
      { "label": "DPS",    "chars": ["Nefer"] },
      { "label": "Buffer", "chars": ["Lauma"] },
      { "label": "Hydro",  "chars": ["Columbina", "Nilou", "Kokomi", "Aino"] },
      { "label": "Flex",   "chars": ["Nilou", "Nahida", "Sucrose", "Kokomi"] }
    ]
  },
  {
    "name": "Flins Lunar-Charged", "tier": 0, "tags": ["Lunar-Charged", "Electro", "Hydro"],
    "notes": "Ineffa provides off-field Electro and enables Lunar-Charged; Aino or Columbina supply Hydro. Furina can't be used in Lunar comps.",
    "roles": [
      { "label": "DPS",     "chars": ["Flins"] },
      { "label": "Electro", "chars": ["Ineffa"] },
      { "label": "Hydro",   "chars": ["Aino", "Columbina"] },
      { "label": "Support", "chars": ["Xilonen", "Jahoda", "Sucrose"] }
    ]
  },
  {
    "name": "Zibai Lunar-Crystallize", "tier": 0, "tags": ["Lunar-Crystallize", "Geo", "Hydro"],
    "notes": "Columbina handles Hydro application; Linnea is the standard Lunar-Crystallize sub-DPS, with Geo RES shred, buffs, and healing. Gorou or Zhongli can replace Illuga. F2P: Zibai / Illuga / Aino / Dahlia. Adding Ineffa makes a Lunar-Charged hybrid, but Linnea works less well there.",
    "roles": [
      { "label": "DPS",     "chars": ["Zibai"] },
      { "label": "Hydro",   "chars": ["Columbina", "Aino"] },
      { "label": "Geo",     "chars": ["Linnea"] },
      { "label": "Support", "chars": ["Illuga", "Gorou", "Zhongli", "Dahlia"] }
    ]
  },
  // --- Tier 1 ---
  {
    "name": "Neuvillette Hypercarry", "tier": 1, "tags": ["Hydro"],
    "notes": "Furina dramatically boosts damage via HP fluctuation. Anemo for resistance shred.",
    "roles": [
      { "label": "DPS",    "chars": ["Neuvillette"] },
      { "label": "Archon", "chars": ["Furina"] },
      { "label": "Anemo",  "chars": ["Kazuha", "Venti", "Sucrose"] },
      { "label": "Flex",   "chars": ["Zhongli", "Charlotte", "Layla", "Nahida", "Fischl"] }
    ]
  },
  {
    "name": "Skirk Freeze", "tier": 1, "tags": ["Freeze"],
    "notes": "Current top Freeze team. Escoffier provides Cryo application and strong buffs. Furina can't be used in Lunar comps so she's a natural fit here alongside Skirk. 7.1: Vodyanitsa's Cryo/Hydro RES shred makes her a top Hydro pick — run her with or instead of Furina.",
    "roles": [
      { "label": "DPS",   "chars": ["Skirk"] },
      { "label": "Cryo",  "chars": ["Escoffier"] },
      { "label": "Hydro", "chars": ["Furina", "Vodyanitsa", "Neuvillette", "Kokomi"] },
      { "label": "Flex",  "chars": ["Vodyanitsa", "Shenhe", "Kazuha", "Venti"] }
    ]
  },
  {
    "name": "Hu Tao Double Hydro", "tier": 1, "tags": ["Vaporize"],
    "notes": "Run both Xingqiu and Yelan for consistent Vaporize. Zhongli shields protect Hu Tao.",
    "roles": [
      { "label": "DPS",     "chars": ["Hu Tao"] },
      { "label": "Hydro 1", "chars": ["Yelan", "Xingqiu"] },
      { "label": "Hydro 2", "chars": ["Xingqiu", "Yelan"] },
      { "label": "Support", "chars": ["Zhongli", "Layla", "Albedo"] }
    ]
  },
  {
    "name": "Hyperbloom", "tier": 1, "tags": ["Hyperbloom"],
    "notes": "Electro-triggered Dendro seeds deal huge AoE damage. Kokomi for field Hydro.",
    "roles": [
      { "label": "Dendro",  "chars": ["Nahida", "Collei", "Kirara", "Yaoyao"] },
      { "label": "Hydro",   "chars": ["Kamisato Ayato", "Kokomi", "Yelan", "Xingqiu", "Barbara", "Furina"] },
      { "label": "Electro", "chars": ["Raiden Shogun", "Fischl", "Kuki Shinobu", "Beidou"] },
      { "label": "Flex",    "chars": ["Kazuha", "Zhongli", "Nahida", "Baizhu"] }
    ]
  },
  {
    "name": "Varka Hexerei", "tier": 1, "tags": ["Hexerei", "Anemo"],
    "notes": "Two or more Hexerei characters unlock Hexerei: Secret Rite, which buffs every Hexerei member. Nicole is the best Hexerei support: she gives a shield, a team-wide ATK buff, and coordinated attacks. Prune gives an extra ATK buff to Anemo Hexerei DPS like Varka.",
    "roles": [
      { "label": "DPS",     "chars": ["Varka"] },
      { "label": "Support", "chars": ["Nicole"] },
      { "label": "Sub DPS", "chars": ["Durin"] },
      { "label": "Flex",    "chars": ["Lohen", "Prune", "Venti", "Citlali"] }
    ]
  },
  // --- Tier 2 ---
  {
    "name": "Yae Miko Aggravate", "tier": 2, "tags": ["Aggravate"],
    "notes": "Nahida applies Dendro off-field; Kazuha boosts Electro DMG bonus.",
    "roles": [
      { "label": "DPS",     "chars": ["Yae Miko"] },
      { "label": "Electro", "chars": ["Fischl", "Raiden Shogun", "Beidou"] },
      { "label": "Dendro",  "chars": ["Nahida", "Collei"] },
      { "label": "Anemo",   "chars": ["Kazuha", "Sucrose"] }
    ]
  },
  {
    "name": "Clorinde Aggravate", "tier": 2, "tags": ["Aggravate"],
    "notes": "High single-target Electro DPS; Kazuha amplifies and groups.",
    "roles": [
      { "label": "DPS",     "chars": ["Clorinde"] },
      { "label": "Electro", "chars": ["Fischl", "Raiden Shogun"] },
      { "label": "Dendro",  "chars": ["Nahida", "Collei"] },
      { "label": "Anemo",   "chars": ["Kazuha", "Sucrose"] }
    ]
  },
  {
    "name": "Mualani Vaporize", "tier": 2, "tags": ["Hydro", "Vaporize"],
    "notes": "Furina dramatically boosts Mualani's shark bite damage.",
    "roles": [
      { "label": "DPS",    "chars": ["Mualani"] },
      { "label": "Archon", "chars": ["Furina"] },
      { "label": "Pyro",   "chars": ["Bennett", "Xiangling"] },
      { "label": "Anemo",  "chars": ["Kazuha", "Venti", "Sucrose"] }
    ]
  },
  {
    "name": "Kinich Dendro", "tier": 2, "tags": ["Dendro", "Natlan"],
    "notes": "Nahida enables consistent Dendro reactions. Xilonen is near-required — provides Pyro/Dendro RES shred and healing. Furina boosts off-field scaling.",
    "roles": [
      { "label": "DPS",     "chars": ["Kinich"] },
      { "label": "Dendro",  "chars": ["Nahida", "Collei"] },
      { "label": "Support", "chars": ["Xilonen"] },
      { "label": "Flex",    "chars": ["Furina", "Bennett", "Kazuha", "Zhongli"] }
    ]
  },
  {
    "name": "Xiao Hypercarry", "tier": 2, "tags": ["Anemo", "Plunge"],
    "notes": "Xianyun enables buffed plunge attacks. Faruzan shreds Anemo resistance.",
    "roles": [
      { "label": "DPS",     "chars": ["Xiao"] },
      { "label": "Buffer",  "chars": ["Faruzan"] },
      { "label": "Jump",    "chars": ["Xianyun", "Jean"] },
      { "label": "Support", "chars": ["Furina", "Bennett", "Zhongli", "Layla"] }
    ]
  },
  {
    "name": "Wanderer Hypercarry", "tier": 2, "tags": ["Anemo"],
    "notes": "Faruzan is essentially required. Furina or Bennett provide big multipliers.",
    "roles": [
      { "label": "DPS",     "chars": ["Wanderer"] },
      { "label": "Buffer",  "chars": ["Faruzan"] },
      { "label": "Support", "chars": ["Furina", "Bennett", "Zhongli", "Layla"] },
      { "label": "Flex",    "chars": ["Zhongli", "Layla", "Fischl", "Nahida"] }
    ]
  },
  {
    "name": "Ayaka Freeze", "tier": 2, "tags": ["Freeze"],
    "notes": "Freeze keeps enemies locked. Venti/Kazuha group and shred resistance. Note: Skirk Freeze is now the premier Freeze team; Ayaka is a strong budget alternative. Gains a lot from Vodyanitsa's RES shred in 7.1.",
    "roles": [
      { "label": "DPS",   "chars": ["Kamisato Ayaka"] },
      { "label": "Hydro", "chars": ["Vodyanitsa", "Kokomi", "Mona", "Barbara"] },
      { "label": "Cryo",  "chars": ["Shenhe", "Rosaria", "Diona"] },
      { "label": "Anemo", "chars": ["Kazuha", "Venti"] }
    ]
  },
  {
    "name": "Lohen Melt", "tier": 2, "tags": ["Melt", "Hexerei", "Cryo"],
    "notes": "Lohen's fast Cryo application lets Durin trigger Melt in his Dragon of Dark Decay form. Lohen, Durin, and Nicole are all Hexerei, so Secret Rite is always active. Moved up in 7.1 because Vodyanitsa strengthens his Freeze option (Lohen / Furina / Escoffier / Vodyanitsa or Mona).",
    "roles": [
      { "label": "DPS",     "chars": ["Lohen"] },
      { "label": "Sub DPS", "chars": ["Durin"] },
      { "label": "Support", "chars": ["Nicole"] },
      { "label": "Flex",    "chars": ["Citlali", "Xilonen", "Mona", "Sucrose"] }
    ]
  },
  // --- Solid / Niche ---
  {
    "name": "Wriothesley Freeze", "tier": 3, "tags": ["Freeze"],
    "notes": "Furina synergizes with Wriothesley's low-HP mechanic for big multipliers. Note: Skirk Freeze is now the top Freeze team; Wriothesley is a solid second option.",
    "roles": [
      { "label": "DPS",   "chars": ["Wriothesley"] },
      { "label": "Hydro", "chars": ["Furina", "Kokomi"] },
      { "label": "Cryo",  "chars": ["Shenhe", "Rosaria", "Diona"] },
      { "label": "Anemo", "chars": ["Kazuha", "Venti"] }
    ]
  },
  {
    "name": "Ganyu Freeze", "tier": 3, "tags": ["Freeze"],
    "notes": "Long-range AoE Cryo with Venti for mass grouping. Very consistent against hordes. Note: Skirk Freeze has overtaken this as the top Freeze comp.",
    "roles": [
      { "label": "DPS",   "chars": ["Ganyu"] },
      { "label": "Hydro", "chars": ["Kokomi", "Mona", "Barbara"] },
      { "label": "Anemo", "chars": ["Venti", "Kazuha"] },
      { "label": "Cryo",  "chars": ["Shenhe", "Diona", "Rosaria"] }
    ]
  },
  {
    "name": "Nilou Bloom", "tier": 3, "tags": ["Bloom"],
    "notes": "Full Hydro+Dendro only — no other elements. Nilou boosts Bloom damage significantly.",
    "roles": [
      { "label": "Core",   "chars": ["Nilou"] },
      { "label": "Dendro", "chars": ["Nahida", "Baizhu", "Yaoyao"] },
      { "label": "Healer", "chars": ["Kokomi", "Baizhu", "Barbara"] },
      { "label": "Dendro", "chars": ["Collei", "Nahida", "Kirara"] }
    ]
  },
  {
    "name": "Lyney Mono Pyro", "tier": 3, "tags": ["Pyro"],
    "notes": "Full Pyro team — Chevreuse buffs all Pyro members and shreds Pyro/Electro RES. Avoids off-element reactions that would dilute Lyney's charged attacks.",
    "roles": [
      { "label": "DPS",    "chars": ["Lyney"] },
      { "label": "Buffer", "chars": ["Bennett"] },
      { "label": "Pyro",   "chars": ["Chevreuse"] },
      { "label": "Pyro",   "chars": ["Xiangling", "Thoma", "Yanfei"] }
    ]
  },
  {
    "name": "Navia Geo", "tier": 3, "tags": ["Geo"],
    "notes": "Fischl generates Crystalize off-field; Zhongli shreds and shields.",
    "roles": [
      { "label": "DPS",     "chars": ["Navia"] },
      { "label": "Geo",     "chars": ["Zhongli", "Albedo"] },
      { "label": "Electro", "chars": ["Fischl", "Beidou"] },
      { "label": "Flex",    "chars": ["Furina", "Kazuha", "Bennett"] }
    ]
  },
  {
    "name": "Itto Mono Geo", "tier": 3, "tags": ["Geo"],
    "notes": "Gorou is essential for Itto — triple Geo unlocks all Gorou buffs.",
    "roles": [
      { "label": "DPS",      "chars": ["Arataki Itto"] },
      { "label": "Buffer",   "chars": ["Gorou"] },
      { "label": "Geo 3rd",  "chars": ["Albedo", "Zhongli", "Ningguang"] },
      { "label": "Flex Geo", "chars": ["Zhongli", "Albedo", "Ningguang"] }
    ]
  },
  {
    "name": "Cyno Aggravate", "tier": 3, "tags": ["Aggravate"],
    "notes": "Long burst window; Nahida keeps Dendro applied throughout Cyno's field time.",
    "roles": [
      { "label": "DPS",     "chars": ["Cyno"] },
      { "label": "Dendro",  "chars": ["Nahida"] },
      { "label": "Electro", "chars": ["Fischl", "Beidou", "Raiden Shogun"] },
      { "label": "Support", "chars": ["Zhongli", "Kazuha", "Baizhu"] }
    ]
  },
  {
    "name": "Raiden National", "tier": 3, "tags": ["Overloaded"],
    "notes": "Raiden recharges everyone's bursts. Reliable all-content team.",
    "roles": [
      { "label": "Electro", "chars": ["Raiden Shogun"] },
      { "label": "Pyro",    "chars": ["Xiangling"] },
      { "label": "Hydro",   "chars": ["Xingqiu", "Yelan"] },
      { "label": "Buffer",  "chars": ["Bennett"] }
    ]
  },
  // --- Utility Core ---
  {
    "name": "Bennett Xiangling Core", "tier": 4, "tags": ["Vaporize", "Pyro"],
    "notes": "Flexible core that slots into dozens of teams. Run with any Hydro carry.",
    "roles": [
      { "label": "Buffer",   "chars": ["Bennett"] },
      { "label": "Sub DPS",  "chars": ["Xiangling"] },
      { "label": "Hydro",    "chars": ["Xingqiu", "Yelan"] },
      { "label": "Flex DPS", "chars": ["Raiden Shogun", "Eula", "Beidou", "Fischl", "Clorinde"] }
    ]
  }
];
