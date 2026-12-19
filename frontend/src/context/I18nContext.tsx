'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import HeroTts from '../plugins/HeroTtsPlugin';
import HeroOfflineTranslate from '../plugins/HeroOfflineTranslatePlugin';

export type AppLanguage = 'en' | 'te' | 'hi';

export interface OnboardingStep {
  title: string;
  body: string;
}

export interface OfficerTranslations {
  tabs: {
    home: string;
    report: string;
    map: string;
    ptt: string;
    messages: string;
    evidence: string;
  };
  listenAlert: string;
  translateBtn: string;
  downloadingModel: string;
  peerRelayTitle: string;
  peerRelaySubtitleNative: string;
  peerRelaySubtitleWeb: string;
  startPeerMesh: string;
  peerMeshOn: string;
  updating: string;
  sync: string;
  p2pStatus: string;
  nearbyPhones: string;
  queuedSync: string;
  activeP2p: string;
  standby: string;
  webQueue: string;
  linked: string;
  pendingWord: string;
  reportFormTitle: string;
  incidentTypeLabel: string;
  titleLabel: string;
  titlePlaceholder: string;
  summaryLabel: string;
  summaryPlaceholder: string;
  peopleAffectedLabel: string;
  locationLabel: string;
  photoLabel: string;
  capturePhoto: string;
  stampSnapshot: string;
  saveOfflineBtn: string;
  savingBtn: string;
  savedReportsTitle: string;
  noReportsYet: string;
  connectedLabel: string;
  offlineQueueLabel: string;
  localNodeLinked: string;
  missionInboxTitle: string;
  missionInboxSubtitle: string;
  activeLabel: string;
  closedCancelledLabel: string;
  noActiveMissions: string;
  noHistoryMissions: string;
  sosEmergencyWord: string;
  sosTapLabel: string;
  sosBroadcastingLabel: string;
  sosBroadcastSub: string;
  availabilityPrompt: string;
  sectorPersonnel: string;
  availabilityLabels: Record<string, string>;
  incidentTypes: Record<string, string>;
  statuses: Record<string, string>;
}

export interface TranslationBundle {
  langLabel: string;
  ttsLocale: string;
  speakLabel: string;
  stopLabel: string;
  tourLabel: string;
  alertSummaryDefault: string;
  onboardingNext: string;
  onboardingBack: string;
  onboardingDone: string;
  onboardingSkip: string;
  onboardingStepOf: string;
  onboardingListen: string;
  onboardingSteps: OnboardingStep[];
  common: {
    broadcast: string;
    afterActionPdf: string;
    delivered: string;
    read: string;
    pending: string;
    offline: string;
    online: string;
  };
  officer: OfficerTranslations;
}

export const TRANSLATIONS: Record<AppLanguage, TranslationBundle> = {
  en: {
    langLabel: 'English',
    ttsLocale: 'en-IN',
    speakLabel: 'Speak',
    stopLabel: 'Stop',
    tourLabel: 'Guide',
    alertSummaryDefault:
      'HERO Command ready. Use the navigation menu to monitor live incidents, broadcast alerts, or log offline field reports.',
    onboardingNext: 'Next',
    onboardingBack: 'Back',
    onboardingDone: 'Start Using HERO',
    onboardingSkip: 'Skip',
    onboardingStepOf: 'Step',
    onboardingListen: 'Read Step Aloud',
    onboardingSteps: [
      {
        title: '1. Sign In & Role Access',
        body: 'Log in with your badge ID or official email. HERO restricts screens and APIs strictly to your role (State, District, City, Station, or Field Officer).'
      },
      {
        title: '2. Live Map & SOS Intake',
        body: 'Monitor citizen SOS alerts from SafeWalk (HTTPS or SMS Receiver) and field units updating live on the tactical map within 3 seconds.'
      },
      {
        title: '3. Offline Reports & Peer Relay',
        body: 'With zero internet, field officers can still log incidents with photos and relay alerts phone-to-phone using Nearby Connections (Wi-Fi Direct + Bluetooth).'
      },
      {
        title: '4. Broadcasts & After-Action PDF',
        body: 'Commanders can broadcast alerts to all field devices with per-device pending, delivered, and read status, and export After-Action PDF reports.'
      },
      {
        title: '5. Language & Voice Assistance',
        body: 'Switch between English, Telugu, and Hindi at any time using the bottom-right accessibility bar. Tap Speak to hear alerts read aloud offline.'
      }
    ],
    common: {
      broadcast: 'Broadcast Alert',
      afterActionPdf: 'After-Action PDF',
      delivered: 'Delivered',
      read: 'Read',
      pending: 'Pending',
      offline: 'Offline',
      online: 'Online'
    },
    officer: {
      tabs: { home: 'Home', report: 'Report', map: 'Map', ptt: 'Radio', messages: 'Chat', evidence: 'Evidence' },
      listenAlert: 'Listen',
      translateBtn: 'Translate',
      downloadingModel: 'Offline ML Kit pack needed (download once on Wi-Fi)',
      peerRelayTitle: 'Peer-to-Peer Relay (Nearby Connections)',
      peerRelaySubtitleNative: 'Exchanges incidents & message receipts directly via Wi-Fi Direct / Bluetooth in airplane mode.',
      peerRelaySubtitleWeb: 'Nearby Connections runs on Android APK; web browser uses local offline queue + LAN sync.',
      startPeerMesh: 'Start Peer Mesh',
      peerMeshOn: 'Peer Mesh ON',
      updating: 'Updating...',
      sync: 'Sync',
      p2pStatus: 'P2P Status',
      nearbyPhones: 'Nearby Phones',
      queuedSync: 'Queued Sync',
      activeP2p: 'ACTIVE (P2P)',
      standby: 'STANDBY',
      webQueue: 'WEB QUEUE',
      linked: 'LINKED',
      pendingWord: 'PENDING',
      reportFormTitle: 'Offline Incident Report',
      incidentTypeLabel: 'Incident Type',
      titleLabel: 'Short Title',
      titlePlaceholder: 'e.g., Bridge flooding near junction',
      summaryLabel: 'Field Summary',
      summaryPlaceholder: 'Describe situation, hazards, and assistance needed...',
      peopleAffectedLabel: 'People Affected',
      locationLabel: 'Location (GPS / Manual)',
      photoLabel: 'Field Photo',
      capturePhoto: 'Take / Pick Photo',
      stampSnapshot: 'Stamp Telemetry Card',
      saveOfflineBtn: 'Save Incident Offline',
      savingBtn: 'Saving...',
      savedReportsTitle: 'Local & Relayed Incident Queue',
      noReportsYet: 'No offline incidents recorded yet.',
      connectedLabel: 'CONNECTED',
      offlineQueueLabel: 'OFFLINE QUEUE',
      localNodeLinked: 'LOCAL NODE LINKED',
      missionInboxTitle: 'Mission Inbox & Execution',
      missionInboxSubtitle: 'Assigned missions for',
      activeLabel: 'Active',
      closedCancelledLabel: 'Closed/Cancelled',
      noActiveMissions: 'No active dispatched missions assigned to you or your team.',
      noHistoryMissions: 'No completed or cancelled mission history recorded yet.',
      sosEmergencyWord: 'EMERGENCY',
      sosTapLabel: 'TAP TO TRIGGER SOS',
      sosBroadcastingLabel: 'SOS BEACON BROADCASTING...',
      sosBroadcastSub: 'IMMEDIATELY BROADCASTS EMERGENCY TO ALL MESH TERMINALS',
      availabilityPrompt: 'Update Availability Status:',
      sectorPersonnel: 'Sector Personnel',
      availabilityLabels: {
        Available: 'Available',
        Patrolling: 'Patrolling',
        Busy: 'Busy'
      },
      incidentTypes: {
        flood: 'Flooding / Waterlogging',
        fire: 'Fire / Explosion',
        accident: 'Road / Traffic Accident',
        collapse: 'Building / Structure Collapse',
        medical: 'Medical / Mass Casualty',
        landslide: 'Landslide / Mudslide',
        law_order: 'Law & Order / Crowd',
        other: 'Other Field Incident'
      },
      statuses: {
        available: 'Available',
        patrolling: 'Patrolling',
        assigned: 'Assigned',
        acknowledged: 'Acknowledged',
        en_route: 'En Route',
        on_scene: 'On Scene',
        completed: 'Completed',
        offline: 'Offline'
      }
    }
  },
  te: {
    langLabel: 'తెలుగు',
    ttsLocale: 'te-IN',
    speakLabel: 'వినండి',
    stopLabel: 'ఆపండి',
    tourLabel: 'గైడ్',
    alertSummaryDefault:
      'హీరో కమాండ్ సిద్ధంగా ఉంది. లైవ్ సంఘటనలను చూడటానికి, హెచ్చరికలను పంపడానికి లేదా ఆఫ్‌లైన్ నివేదికలు నమోదు చేయడానికి మెనూ ఉపయోగించండి.',
    onboardingNext: 'తరువాత',
    onboardingBack: 'వెనుకకు',
    onboardingDone: 'హీరో ప్రారంభించండి',
    onboardingSkip: 'దాటవేయి',
    onboardingStepOf: 'దశ',
    onboardingListen: 'ఈ దశను వినండి',
    onboardingSteps: [
      {
        title: '1. లాగిన్ & పాత్ర ఆధారిత ప్రవేశం',
        body: 'మీ బ్యాడ్జ్ ID లేదా అధికారిక ఇమెయిల్‌తో లాగిన్ అవ్వండి. మీ పాత్రకు (రాష్ట్ర, జిల్లా, నగర, స్టేషన్, లేదా ఫీల్డ్ అధికారి) తగిన స్క్రీన్‌లు మాత్రమే అందుబాటులో ఉంటాయి.'
      },
      {
        title: '2. లైవ్ మ్యాప్ & SOS స్వీకరణ',
        body: 'సేఫ్‌వాక్ (HTTPS లేదా SMS రిసీవర్) నుండి వచ్చే పౌర SOS హెచ్చరికలు మరియు యూనిట్ల స్థితి 3 సెకన్లలో మ్యాప్‌పై లైవ్‌గా కనిపిస్తాయి.'
      },
      {
        title: '3. ఆఫ్‌లైన్ నివేదికలు & పీర్ రిలే',
        body: 'ఇంటర్నెట్ లేకపోయినా ఫీల్డ్ అధికారులు ఫోటోలతో సంఘటనలను నమోదు చేసి, వై-ఫై డైరెక్ట్ / బ్లూటూత్ ద్వారా ఫోన్-టు-ఫోన్ పంపగలరు.'
      },
      {
        title: '4. బ్రాడ్‌కాస్ట్ & ఆఫ్టర్-యాక్షన్ PDF',
        body: 'కమాండర్లు అన్ని ఫీల్డ్ పరికరాలకు హెచ్చరికలను పంపి, ప్రతి పరికరం డెలివరీ/చదివిన స్థితిని చూడవచ్చు మరియు PDF నివేదికను డౌన్‌లోడ్ చేయవచ్చు.'
      },
      {
        title: '5. భాష & వాయిస్ సహాయం',
        body: 'దిగువ కుడి వైపు బటన్‌లతో ఇంగ్లీష్, తెలుగు, హిందీ మధ్య మారండి. హెచ్చరికలను ఆఫ్‌లైన్‌లో బిగ్గరగా వినడానికి వినండి నొక్కండి.'
      }
    ],
    common: {
      broadcast: 'హెచ్చరిక ప్రసారం',
      afterActionPdf: 'PDF నివేదిక',
      delivered: 'చేరింది',
      read: 'చదివారు',
      pending: 'పెండింగ్',
      offline: 'ఆఫ్‌లైన్',
      online: 'ఆన్‌లైన్'
    },
    officer: {
      tabs: { home: 'హోమ్', report: 'నివేదిక', map: 'మ్యాప్', ptt: 'రేడియో', messages: 'చాట్', evidence: 'సాక్ష్యాలు' },
      listenAlert: 'వినండి',
      translateBtn: 'అనువదించు',
      downloadingModel: 'ఆఫ్‌లైన్ ML Kit భాషా ప్యాక్ అవసరం (Wi-Fi లో ఒకసారి డౌన్‌లోడ్ చేయండి)',
      peerRelayTitle: 'పీర్-టు-పీర్ రిలే (Nearby Connections)',
      peerRelaySubtitleNative: 'ఎయిర్‌ప్లేన్ మోడ్‌లో Wi-Fi డైరెక్ట్ / బ్లూటూత్ ద్వారా సంఘటనలు & రసీదులను నేరుగా పంపుతుంది.',
      peerRelaySubtitleWeb: 'Android APK లో Nearby Connections పనిచేస్తుంది; బ్రౌజర్‌లో ఆఫ్‌లైన్ క్యూ & LAN సింక్ వాడుతుంది.',
      startPeerMesh: 'పీర్ మెష్ ప్రారంభించండి',
      peerMeshOn: 'పీర్ మెష్ ఆన్',
      updating: 'అప్‌డేట్ అవుతోంది...',
      sync: 'సింక్',
      p2pStatus: 'P2P స్థితి',
      nearbyPhones: 'సమీప ఫోన్లు',
      queuedSync: 'సింక్ క్యూ',
      activeP2p: 'క్రియాశీలం (P2P)',
      standby: 'సిద్ధం',
      webQueue: 'వెబ్ క్యూ',
      linked: 'కనెక్ట్ అయ్యాయి',
      pendingWord: 'పెండింగ్',
      reportFormTitle: 'ఆఫ్‌లైన్ సంఘటన నివేదిక',
      incidentTypeLabel: 'సంఘటన రకం',
      titleLabel: 'చిన్న శీర్షిక',
      titlePlaceholder: 'ఉదా: జంక్షన్ వద్ద వంతెన వరద',
      summaryLabel: 'క్షేత్ర వివరాలు',
      summaryPlaceholder: 'పరిస్థితి, ప్రమాదాలు మరియు అవసరమైన సహాయం వివరించండి...',
      peopleAffectedLabel: 'ప్రభావితమైన ప్రజలు',
      locationLabel: 'స్థలం (GPS / మాన్యువల్)',
      photoLabel: 'క్షేత్ర ఫోటో',
      capturePhoto: 'ఫోటో తీయండి / ఎంచుకోండి',
      stampSnapshot: 'టెలిమెట్రీ కార్డ్ జతచేయండి',
      saveOfflineBtn: 'ఆఫ్‌లైన్‌లో సేవ్ చేయండి',
      savingBtn: 'సేవ్ అవుతోంది...',
      savedReportsTitle: 'స్థానిక & రిలే సంఘటన క్యూ',
      noReportsYet: 'ఇంకా ఆఫ్‌లైన్ సంఘటనలు నమోదు కాలేదు.',
      connectedLabel: 'కనెక్ట్ అయింది',
      offlineQueueLabel: 'ఆఫ్‌లైన్ క్యూ',
      localNodeLinked: 'స్థానిక నోడ్ లింక్ అయింది',
      missionInboxTitle: 'మిషన్ ఇన్‌బాక్స్ & అమలు',
      missionInboxSubtitle: 'కేటాయించిన మిషన్లు:',
      activeLabel: 'క్రియాశీలం',
      closedCancelledLabel: 'ముగిసినవి/రద్దయినవి',
      noActiveMissions: 'మీకు లేదా మీ బృందానికి కేటాయించిన క్రియాశీల మిషన్లు లేవు.',
      noHistoryMissions: 'ఇంకా పూర్తయిన లేదా రద్దయిన మిషన్ చరిత్ర లేదు.',
      sosEmergencyWord: 'అత్యవసరం',
      sosTapLabel: 'అత్యవసర బటన్ / SOS పంపండి',
      sosBroadcastingLabel: 'SOS సిగ్నల్ ప్రసారమవుతోంది...',
      sosBroadcastSub: 'అన్ని మెష్ టెర్మినళ్లకు వెంటనే అత్యవసర హెచ్చరిక పంపబడుతుంది',
      availabilityPrompt: 'అందుబాటు స్థితి మార్పు:',
      sectorPersonnel: 'సహచర సిబ్బంది',
      availabilityLabels: {
        Available: 'సిద్ధంగా ఉన్నారు',
        Patrolling: 'గస్తీలో ఉన్నారు',
        Busy: 'వేరే పనిలో ఉన్నారు'
      },
      incidentTypes: {
        flood: 'వరద / నీరు నిలవడం',
        fire: 'అగ్ని ప్రమాదం / పేలుడు',
        accident: 'రోడ్డు / ట్రాఫిక్ ప్రమాదం',
        collapse: 'భవన / నిర్మాణ కూలిపోవడం',
        medical: 'వైద్య అత్యవసర పరిస్థితి',
        landslide: 'కొండచరియలు విరిగిపడటం',
        law_order: 'శాంతిభద్రతలు / గుంపు',
        other: 'ఇతర క్షేత్ర సంఘటన'
      },
      statuses: {
        available: 'అందుబాటులో',
        patrolling: 'గస్తీ',
        assigned: 'కేటాయించబడింది',
        acknowledged: 'స్వీకరించబడింది',
        en_route: 'దారిలో ఉన్నారు',
        on_scene: 'సంఘటన స్థలంలో',
        completed: 'పూర్తయింది',
        offline: 'ఆఫ్‌లైన్'
      }
    }
  },
  hi: {
    langLabel: 'हिन्दी',
    ttsLocale: 'hi-IN',
    speakLabel: 'सुनें',
    stopLabel: 'रोकें',
    tourLabel: 'गाइड',
    alertSummaryDefault:
      'हीरो कमांड तैयार है। लाइव घटनाएं देखने, अलर्ट प्रसारित करने या ऑफ़लाइन रिपोर्ट दर्ज करने के लिए मेनू का उपयोग करें।',
    onboardingNext: 'आगे',
    onboardingBack: 'पीछे',
    onboardingDone: 'हीरो शुरू करें',
    onboardingSkip: 'छोड़ें',
    onboardingStepOf: 'चरण',
    onboardingListen: 'इस चरण को सुनें',
    onboardingSteps: [
      {
        title: '1. लॉगिन और भूमिका-आधारित पहुँच',
        body: 'अपनी बैज आईडी या आधिकारिक ईमेल से लॉगिन करें। केवल आपकी भूमिका (राज्य, जिला, शहर, थाना, या फ़ील्ड अधिकारी) के अनुसार स्क्रीन और डेटा दिखेंगे।'
      },
      {
        title: '2. लाइव मैप और SOS अलर्ट',
        body: 'सेफवॉक (HTTPS या SMS रिसीवर) से आने वाले SOS अलर्ट और फ़ील्ड यूनिट की स्थिति 3 सेकंड के भीतर लाइव मैप पर अपडेट होती है।'
      },
      {
        title: '3. ऑफ़लाइन रिपोर्ट और पीयर रिले',
        body: 'बिना इंटरनेट के भी अधिकारी फोटो सहित घटना दर्ज कर सकते हैं और Nearby Connections (वाई-फाई डायरेक्ट + ब्लूटूथ) से फ़ोन-टू-फ़ोन भेज सकते हैं।'
      },
      {
        title: '4. ब्रॉडकास्ट और आफ्टर-एक्शन PDF',
        body: 'कमांडर सभी फ़ील्ड डिवाइस पर अलर्ट भेज सकते हैं, प्रति डिवाइस डिलीवरी/रीड स्थिति देख सकते हैं और PDF रिपोर्ट डाउनलोड कर सकते हैं।'
      },
      {
        title: '5. भाषा और वॉइस सहायता',
        body: 'नीचे दाईं ओर दिए गए बार से अंग्रेज़ी, तेलुगु और हिन्दी में बदलें। अलर्ट ऑफ़लाइन सुनने के लिए सुनें बटन दबाएं।'
      }
    ],
    common: {
      broadcast: 'अलर्ट प्रसारित करें',
      afterActionPdf: 'PDF रिपोर्ट',
      delivered: 'पहुँचा',
      read: 'पढ़ा गया',
      pending: 'लंबित',
      offline: 'ऑफ़लाइन',
      online: 'ऑनलाइन'
    },
    officer: {
      tabs: { home: 'होम', report: 'रिपोर्ट', map: 'मैप', ptt: 'रेडियो', messages: 'चैट', evidence: 'साक्ष्य' },
      listenAlert: 'सुनें',
      translateBtn: 'अनुवाद करें',
      downloadingModel: 'ऑफ़लाइन ML Kit पैक आवश्यक (Wi-Fi पर एक बार डाउनलोड करें)',
      peerRelayTitle: 'पीयर-टू-पीयर रिले (Nearby Connections)',
      peerRelaySubtitleNative: 'एयरप्लेन मोड में Wi-Fi डायरेक्ट / ब्लूटूथ से सीधे घटनाएं और रसीदें भेजता है।',
      peerRelaySubtitleWeb: 'Android APK में Nearby Connections चलता है; ब्राउज़र में ऑफ़लाइन क्यू व LAN सिंक उपयोग होता है।',
      startPeerMesh: 'पीयर मेश शुरू करें',
      peerMeshOn: 'पीयर मेश चालू',
      updating: 'अपडेट हो रहा...',
      sync: 'सिंक',
      p2pStatus: 'P2P स्थिति',
      nearbyPhones: 'नज़दीकी फ़ोन',
      queuedSync: 'सिंक क्यू',
      activeP2p: 'सक्रिय (P2P)',
      standby: 'तैयार',
      webQueue: 'वेब क्यू',
      linked: 'जुड़े हुए',
      pendingWord: 'लंबित',
      reportFormTitle: 'ऑफ़लाइन घटना रिपोर्ट',
      incidentTypeLabel: 'घटना का प्रकार',
      titleLabel: 'संक्षिप्त शीर्षक',
      titlePlaceholder: 'जैसे: जंक्शन के पास पुल पर जलभराव',
      summaryLabel: 'फ़ील्ड विवरण',
      summaryPlaceholder: 'स्थिति, ख़तरे और आवश्यक सहायता लिखें...',
      peopleAffectedLabel: 'प्रभावित लोग',
      locationLabel: 'स्थान (GPS / मैन्युअल)',
      photoLabel: 'फ़ील्ड फ़ोटो',
      capturePhoto: 'फ़ोटो लें / चुनें',
      stampSnapshot: 'टेलीमेट्री कार्ड जोड़ें',
      saveOfflineBtn: 'ऑफ़लाइन सेव करें',
      savingBtn: 'सेव हो रहा है...',
      savedReportsTitle: 'स्थानीय व रिले घटना सूची',
      noReportsYet: 'अभी तक कोई ऑफ़लाइन घटना दर्ज नहीं हुई।',
      connectedLabel: 'कनेक्टेड',
      offlineQueueLabel: 'ऑफ़लाइन क्यू',
      localNodeLinked: 'स्थानीय नोड जुड़ा है',
      missionInboxTitle: 'मिशन इनबॉक्स व निष्पादन',
      missionInboxSubtitle: 'नियुक्त मिशन:',
      activeLabel: 'सक्रिय',
      closedCancelledLabel: 'पूर्ण/रद्द',
      noActiveMissions: 'आपको या आपकी टीम को कोई सक्रिय मिशन नहीं सौंपा गया है।',
      noHistoryMissions: 'अभी तक कोई पूर्ण या रद्द मिशन इतिहास नहीं है।',
      sosEmergencyWord: 'आपातकाल',
      sosTapLabel: 'आपातकालीन बटन / SOS भेजें',
      sosBroadcastingLabel: 'SOS सिग्नल प्रसारित हो रहा है...',
      sosBroadcastSub: 'सभी मेश टर्मिनलों पर तुरंत आपातकालीन अलर्ट भेजा जाएगा',
      availabilityPrompt: 'उपलब्धता स्थिति बदलें:',
      sectorPersonnel: 'सहायक कर्मी',
      availabilityLabels: {
        Available: 'उपलब्ध',
        Patrolling: 'गश्त पर',
        Busy: 'व्यस्त'
      },
      incidentTypes: {
        flood: 'बाढ़ / जलभराव',
        fire: 'आग / विस्फोट',
        accident: 'सड़क / यातायात दुर्घटना',
        collapse: 'भवन / संरचना गिरना',
        medical: 'चिकित्सा आपातकाल',
        landslide: 'भूस्खलन',
        law_order: 'कानून-व्यवस्था / भीड़',
        other: 'अन्य फ़ील्ड घटना'
      },
      statuses: {
        available: 'उपलब्ध',
        patrolling: 'गश्त पर',
        assigned: 'नियुक्त',
        acknowledged: 'स्वीकृत',
        en_route: 'रास्ते में',
        on_scene: 'मौके पर',
        completed: 'पूर्ण',
        offline: 'ऑफ़लाइन'
      }
    }
  }
};

export interface StructuredAlertInput {
  incidentType?: string | null;
  peopleAffected?: number | null;
  status?: string | null;
  priority?: string | null;
}

/**
 * Layer 2: Structured code-based alert formatter.
 * Renders language-independent incident codes into localized English, Telugu, or Hindi
 * with zero ML model size — ideal for offline P2P and 160-char SMS relays.
 */
export function formatStructuredAlert(input: StructuredAlertInput, lang: AppLanguage): string {
  const bundle = TRANSLATIONS[lang];
  const typeKey = (input.incidentType || 'other').toLowerCase();
  const typeLabel = bundle.officer.incidentTypes[typeKey] || bundle.officer.incidentTypes.other;
  const people = Number.isFinite(Number(input.peopleAffected)) ? Math.max(0, Math.round(Number(input.peopleAffected))) : 0;
  const statusKey = (input.status || '').toLowerCase();
  const statusLabel = bundle.officer.statuses[statusKey] || '';
  const prio = input.priority ? `(${input.priority}) ` : '';

  if (lang === 'te') {
    return `${prio}${typeLabel} హెచ్చరిక. ${people} మంది ప్రభావితమయ్యారు.${statusLabel ? ` స్థితి: ${statusLabel}.` : ''}`;
  }
  if (lang === 'hi') {
    return `${prio}${typeLabel} अलर्ट। ${people} लोग प्रभावित।${statusLabel ? ` स्थिति: ${statusLabel}।` : ''}`;
  }
  return `${prio}${typeLabel} alert. ${people} people affected.${statusLabel ? ` Status: ${statusLabel}.` : ''}`;
}

const LANG_STORAGE_KEY = 'hero_language';
const ONBOARDING_STORAGE_KEY = 'hero_onboarding_done_v1';

interface I18nContextValue {
  language: AppLanguage;
  setLanguage: (lang: AppLanguage) => void;
  t: TranslationBundle;
  isSpeaking: boolean;
  speak: (text: string, overrideLang?: AppLanguage) => void;
  stopSpeaking: () => void;
  formatAlert: (input: StructuredAlertInput) => string;
  translateFreeText: (text: string, sourceLang?: AppLanguage, targetLang?: AppLanguage) => Promise<{
    translatedText: string;
    engine: string;
  }>;
  isNativeAndroid: boolean;
  isOnboardingOpen: boolean;
  openOnboarding: () => void;
  closeOnboarding: () => void;
  completeOnboarding: () => void;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [language, setLanguageState] = useState<AppLanguage>('en');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(false);
  const isNativeAndroid = typeof window !== 'undefined' && Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'en' || saved === 'te' || saved === 'hi') {
        setLanguageState(saved);
        document.documentElement.lang = saved;
      }
      const done = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
      if (!done) {
        setIsOnboardingOpen(true);
      }
    } catch {
      // Ignore storage access errors in restricted WebViews
    }
  }, []);

  const setLanguage = useCallback((lang: AppLanguage) => {
    setLanguageState(lang);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, lang);
      window.localStorage.setItem('hero_login_lang', lang);
      document.documentElement.lang = lang;
    } catch {
      // Ignore storage errors
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    if (isNativeAndroid) {
      void HeroTts.stop().catch(() => {});
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }, [isNativeAndroid]);

  const speak = useCallback(
    (text: string, overrideLang?: AppLanguage) => {
      if (!text.trim()) return;
      const targetLang = overrideLang || language;
      const locale = TRANSLATIONS[targetLang].ttsLocale;

      // Prefer native Android TextToSpeech on Capacitor APK for reliable offline te-IN / hi-IN audio
      if (isNativeAndroid) {
        setIsSpeaking(true);
        void HeroTts.speak({ text, lang: locale, rate: 0.95 })
          .then(() => setIsSpeaking(false))
          .catch(() => {
            // Fall back to WebView speechSynthesis if native TTS init not ready
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
              try {
                const u = new SpeechSynthesisUtterance(text);
                u.lang = locale;
                u.rate = 0.95;
                u.onend = () => setIsSpeaking(false);
                u.onerror = () => setIsSpeaking(false);
                window.speechSynthesis.speak(u);
              } catch {
                setIsSpeaking(false);
              }
            } else {
              setIsSpeaking(false);
            }
          });
        return;
      }

      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return;
      }
      try {
        window.speechSynthesis.cancel();
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = locale;
        utterance.rate = 0.95;

        const voices = window.speechSynthesis.getVoices?.() || [];
        const matched =
          voices.find((v) => v.lang.toLowerCase() === locale.toLowerCase()) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(targetLang));
        if (matched) {
          utterance.voice = matched;
        }

        utterance.onstart = () => setIsSpeaking(true);
        utterance.onend = () => setIsSpeaking(false);
        utterance.onerror = () => setIsSpeaking(false);
        window.speechSynthesis.speak(utterance);
      } catch {
        setIsSpeaking(false);
      }
    },
    [language, isNativeAndroid]
  );

  const formatAlert = useCallback(
    (input: StructuredAlertInput) => formatStructuredAlert(input, language),
    [language]
  );

  const translateFreeText = useCallback(
    async (text: string, sourceLang?: AppLanguage, targetLang?: AppLanguage) => {
      const target = targetLang || language;
      const source = sourceLang || (target === 'en' ? 'te' : 'en');
      if (!text.trim() || source === target) {
        return { translatedText: text, engine: 'passthrough' };
      }
      if (isNativeAndroid) {
        const res = await HeroOfflineTranslate.translate({
          text,
          sourceLang: source,
          targetLang: target
        });
        return { translatedText: res.translatedText, engine: res.engine };
      }
      return {
        translatedText: text,
        engine: 'web_no_mlkit'
      };
    },
    [language, isNativeAndroid]
  );

  const openOnboarding = useCallback(() => setIsOnboardingOpen(true), []);
  const closeOnboarding = useCallback(() => setIsOnboardingOpen(false), []);
  const completeOnboarding = useCallback(() => {
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch {
      // Ignore storage errors
    }
    setIsOnboardingOpen(false);
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      language,
      setLanguage,
      t: TRANSLATIONS[language],
      isSpeaking,
      speak,
      stopSpeaking,
      formatAlert,
      translateFreeText,
      isNativeAndroid,
      isOnboardingOpen,
      openOnboarding,
      closeOnboarding,
      completeOnboarding
    }),
    [
      language,
      setLanguage,
      isSpeaking,
      speak,
      stopSpeaking,
      formatAlert,
      translateFreeText,
      isNativeAndroid,
      isOnboardingOpen,
      openOnboarding,
      closeOnboarding,
      completeOnboarding
    ]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within an I18nProvider.');
  }
  return ctx;
}
