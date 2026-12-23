// The Links page reads from this list. To add a link, copy one line inside a section.
// Only https:// links are shown. Sections with no links are hidden automatically.
import { GAME_URL } from './state.js';

// The PostLogic community server (tickets for ban appeals and bug reports). The rules page uses this too.
export const POSTLOGIC_DISCORD = 'https://discord.gg/TkkTeU3EuU';

export const LINK_SECTIONS = [
  {
    title: 'Build Logic',
    links: [
      { name: 'Build Logic on Roblox', url: GAME_URL, note: 'The game this site is for.' },
      { name: "Tomtom's site", url: 'https://tomtom4500.ca/', note: "Tomtom's own website." },
      { name: 'Build Logic wiki', url: 'https://robloxbuildlogic.miraheze.org/wiki/Main_Page', note: 'Guides and information about the game.' },
    ],
  },
  {
    title: 'Community',
    links: [
      { name: 'PostLogic Discord server', url: POSTLOGIC_DISCORD, note: 'Appeal a ban, report a bug and get PostLogic news.' },
      { name: 'Build Logic Discord server', url: 'https://discord.gg/hdXvHukT4f', note: 'Chat with other builders.' },
      { name: 'Build Logic news', url: 'https://tehspainy.my.canva.site/buildlogicnews-deertato', note: 'News about the game. Unofficial.' },
      { name: 'Build Logic hall of fame', url: 'https://waterexedomains.my.canva.site/buildlogic-halloffame', note: 'Great builds and builders. Unofficial.' },
      { name: 'Build Logic forums', url: 'https://buildlogicforums.onrender.com/', note: 'A forum for Build Logic players. Unofficial, made by polenacek.' },
      { name: "Fuzeoi's creations", url: 'https://fuzeoicreations.my.canva.site/fuzeoicreations', note: "Fuzeoi's creations." },
      { name: "Mint's site", url: 'https://jimhasaburger.com/buildlogic/', note: "Mint's Build Logic site." },
    ],
  },
  {
    title: 'Tools',
    links: [
      { name: 'KsaweroBL', url: 'https://ksawerobl.onrender.com/', note: 'Build Logic tools.' },
      { name: 'intensblapi', url: 'https://intensblapi.onrender.com/', note: 'Build Logic tools.' },
      { name: "Pixelstarlight's site", url: 'https://pixelstaronrblx.onrender.com/', note: 'More Build Logic tools.' },
      { name: 'httpmitter', url: 'https://httpmitter.onrender.com/', note: 'An API for Build Logic drawing.' },
    ],
  },
];

// The hidden sentence at the bottom of the Links page.
export const SECRET_SENTENCE = 'there is no such a thing as summoning motmot0054';
