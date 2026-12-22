// ==========================================
// --- COMPANION: a friend who asks things, not a form ---
//   1. After sign-in and a full page load, Mindsence says hello out loud and asks your name and how you are.
//   2. After the first exchange it asks what kind of songs you like, and puts some on.
//   3. After 3-4 messages it asks your favourite colour and slowly shifts the whole site towards it.
// Nothing here talks to a model, runs during a crisis, or repeats itself. Everything is skippable by just chatting on.
// ==========================================

const COMPANION_TEXT = {
    en: { cGreet: "Hi, I'm Mindsence 🤍 I'm really glad you're here. What should I call you? And how are you doing today?",
          cSongs: "By the way, what kind of songs do you like? Tell me, and I'll put something on for you.",
          cSongsOk: "Lovely choice. Putting on {g} for you now. The little player is there if you want to change it.",
          cSongsNone: "I don't have that exact style yet, so I put on something calm for now. Tell me anything you like and I'll try to match it.",
          cColor: "One more thing, I'm curious: what's your favourite colour? I'd love to make this place feel a bit more like you.",
          cColorOk: "{c}! I love that. There, it is yours now.",
          cColorNone: "I couldn't catch that colour. Try a simple one, like blue, pink or green?",
          cColorReset: "Back to the original look.", cMusicOff: "Okay, music off. Say the word and I'll put something on again.", cMusicNext: "Next one coming up." },
    hi: { cGreet: "नमस्ते, मैं Mindsence हूँ 🤍 आप यहाँ हैं, मुझे बहुत अच्छा लगा। मैं आपको किस नाम से बुलाऊँ? और आज आप कैसे हैं?",
          cSongs: "वैसे, आपको कैसे गाने पसंद हैं? बताइए, मैं आपके लिए कुछ चला देता हूँ।",
          cSongsOk: "बहुत बढ़िया पसंद। अभी आपके लिए {g} चला रहा हूँ। चाहें तो छोटे प्लेयर से बदल सकते हैं।",
          cSongsNone: "ऐसा ठीक वही स्टाइल मेरे पास अभी नहीं है, इसलिए कुछ शांत चला दिया है। जो पसंद हो बताइए, मैं मिलाने की कोशिश करूँगा।",
          cColor: "एक बात और, मुझे जानना है: आपका पसंदीदा रंग कौन सा है? मैं इस जगह को थोड़ा आपके जैसा बनाना चाहता हूँ।",
          cColorOk: "{c}! मुझे बहुत पसंद आया। देखिए, मैं धीरे-धीरे इस जगह को उसी रंग में ढाल दूँगा।",
          cColorNone: "मैं वो रंग समझ नहीं पाया। कोई सीधा सा रंग बताइए, जैसे नीला, गुलाबी या हरा?" },
    kn: { cGreet: "ನಮಸ್ಕಾರ, ನಾನು Mindsence 🤍 ನಿಮ್ಮನ್ನು ಏನೆಂದು ಕರೆಯಲಿ? ಇವತ್ತು ಹೇಗಿದ್ದೀರಿ?",
          cSongs: "ಅಂದಹಾಗೆ, ನಿಮಗೆ ಯಾವ ರೀತಿಯ ಹಾಡುಗಳು ಇಷ್ಟ? ಹೇಳಿ, ನಾನು ಏನಾದರೂ ಹಾಕುತ್ತೇನೆ.",
          cSongsOk: "ಒಳ್ಳೆಯ ಆಯ್ಕೆ. ಈಗ {g} ಹಾಕುತ್ತಿದ್ದೇನೆ. ಬದಲಾಯಿಸಬೇಕಿದ್ದರೆ ಪುಟ್ಟ ಪ್ಲೇಯರ್ ಇಲ್ಲಿದೆ.",
          cSongsNone: "ಆ ಶೈಲಿ ಇನ್ನೂ ನನ್ನ ಬಳಿ ಇಲ್ಲ, ಹಾಗಾಗಿ ಸದ್ಯಕ್ಕೆ ಶಾಂತವಾದದ್ದನ್ನು ಹಾಕಿದ್ದೇನೆ. ನಿಮಗೆ ಇಷ್ಟವಾದದ್ದನ್ನು ಹೇಳಿ, ಹೊಂದಿಸಲು ಪ್ರಯತ್ನಿಸುತ್ತೇನೆ.",
          cColor: "ಇನ್ನೊಂದು ವಿಷಯ, ಕುತೂಹಲ: ನಿಮ್ಮ ನೆಚ್ಚಿನ ಬಣ್ಣ ಯಾವುದು? ಈ ಜಾಗ ನಿಮ್ಮಂತೆಯೇ ಅನಿಸಲಿ ಎಂದು ಬಯಸುತ್ತೇನೆ.",
          cColorOk: "{c}! ತುಂಬಾ ಇಷ್ಟವಾಯಿತು. ನೋಡಿ, ನಿಧಾನವಾಗಿ ಈ ಜಾಗವನ್ನು ಆ ಬಣ್ಣಕ್ಕೆ ತರುತ್ತೇನೆ.",
          cColorNone: "ಆ ಬಣ್ಣ ನನಗೆ ಅರ್ಥವಾಗಲಿಲ್ಲ. ನೀಲಿ, ಗುಲಾಬಿ ಅಥವಾ ಹಸಿರು ಅಂತಹ ಸರಳ ಬಣ್ಣ ಹೇಳುತ್ತೀರಾ?" },
    ta: { cGreet: "வணக்கம், நான் Mindsence 🤍 நீங்கள் இங்கே இருப்பது மகிழ்ச்சி. உங்களை எப்படி அழைக்கட்டும்? இன்று எப்படி இருக்கிறீர்கள்?",
          cSongs: "சொல்லப்போனால், உங்களுக்கு எந்த மாதிரி பாடல்கள் பிடிக்கும்? சொல்லுங்கள், நான் ஏதாவது போடுகிறேன்.",
          cSongsOk: "நல்ல தேர்வு. இப்போது {g} போடுகிறேன். மாற்ற வேண்டுமானால் சிறிய பிளேயர் இங்கே இருக்கிறது.",
          cSongsNone: "அந்த பாணி என்னிடம் இன்னும் இல்லை, அதனால் இப்போதைக்கு அமைதியான இசையைப் போட்டிருக்கிறேன். உங்களுக்குப் பிடித்ததைச் சொல்லுங்கள், பொருத்த முயல்கிறேன்.",
          cColor: "இன்னொன்று, எனக்கு ஆர்வம்: உங்களுக்குப் பிடித்த நிறம் எது? இந்த இடம் உங்களைப் போல உணர வேண்டும் என்று விரும்புகிறேன்.",
          cColorOk: "{c}! எனக்கு ரொம்பப் பிடித்தது. பாருங்கள், மெதுவாக இந்த இடத்தை அந்த நிறத்துக்கு மாற்றுகிறேன்.",
          cColorNone: "அந்த நிறம் எனக்குப் புரியவில்லை. நீலம், இளஞ்சிவப்பு அல்லது பச்சை போன்ற எளிய நிறத்தைச் சொல்லுங்களேன்?" },
    te: { cGreet: "హాయ్, నేను Mindsence 🤍 మీరు ఇక్కడ ఉన్నందుకు చాలా సంతోషం. మిమ్మల్ని ఏమని పిలవాలి? ఈ రోజు ఎలా ఉన్నారు?",
          cSongs: "ఇంతకీ, మీకు ఎలాంటి పాటలు ఇష్టం? చెప్పండి, నేను ఏదైనా పెడతాను.",
          cSongsOk: "మంచి ఎంపిక. ఇప్పుడు {g} పెడుతున్నాను. మార్చాలంటే చిన్న ప్లేయర్ ఇక్కడ ఉంది.",
          cSongsNone: "ఆ శైలి ఇంకా నా దగ్గర లేదు, అందుకే ప్రస్తుతానికి ప్రశాంతమైనది పెట్టాను. మీకు ఇష్టమైనది చెప్పండి, సరిపోల్చడానికి ప్రయత్నిస్తాను.",
          cColor: "ఇంకొకటి, ఆసక్తిగా ఉంది: మీకు ఇష్టమైన రంగు ఏది? ఈ చోటు మీలా అనిపించేలా చేయాలని ఉంది.",
          cColorOk: "{c}! నాకు చాలా నచ్చింది. చూడండి, నెమ్మదిగా ఈ చోటును ఆ రంగులోకి మారుస్తాను.",
          cColorNone: "ఆ రంగు నాకు అర్థం కాలేదు. నీలం, గులాబీ లేదా ఆకుపచ్చ లాంటి సరళమైన రంగు చెప్పగలరా?" },
    bn: { cGreet: "হাই, আমি Mindsence 🤍 আপনি এখানে আছেন, খুব ভালো লাগছে। আপনাকে কী নামে ডাকব? আর আজ কেমন আছেন?",
          cSongs: "আচ্ছা, আপনার কেমন গান ভালো লাগে? বলুন, আমি কিছু চালিয়ে দিই।",
          cSongsOk: "দারুণ পছন্দ। এখন আপনার জন্য {g} চালাচ্ছি। বদলাতে চাইলে ছোট প্লেয়ারটা এখানেই আছে।",
          cSongsNone: "ঠিক ওই ধরনটা এখনও আমার কাছে নেই, তাই আপাতত শান্ত কিছু চালিয়েছি। যা ভালো লাগে বলুন, মেলানোর চেষ্টা করব।",
          cColor: "আরেকটা কথা, জানতে ইচ্ছে করছে: আপনার প্রিয় রং কী? এই জায়গাটাকে একটু আপনার মতো করে তুলতে চাই।",
          cColorOk: "{c}! আমার খুব ভালো লাগল। দেখুন, ধীরে ধীরে এই জায়গাটাকে ওই রঙে সাজিয়ে দেব।",
          cColorNone: "ওই রংটা বুঝতে পারলাম না। নীল, গোলাপি বা সবুজের মতো সহজ একটা রং বলবেন?" },
    mr: { cGreet: "हाय, मी Mindsence 🤍 तुम्ही इथे आहात याचा मला खूप आनंद आहे. तुम्हाला काय म्हणून हाक मारू? आणि आज कसे आहात?",
          cSongs: "तसं, तुम्हाला कशा प्रकारची गाणी आवडतात? सांगा, मी काहीतरी लावतो.",
          cSongsOk: "छान निवड. आता तुमच्यासाठी {g} लावतो आहे. बदलायचं असेल तर छोटा प्लेयर इथे आहे.",
          cSongsNone: "ती शैली माझ्याकडे अजून नाही, म्हणून सध्या शांत काहीतरी लावलं आहे. तुम्हाला आवडेल ते सांगा, जुळवण्याचा प्रयत्न करतो.",
          cColor: "आणखी एक, उत्सुकता आहे: तुमचा आवडता रंग कोणता? ही जागा थोडी तुमच्यासारखी वाटावी असं वाटतं.",
          cColorOk: "{c}! मला खूप आवडला. बघा, हळूहळू ही जागा त्या रंगात रंगवतो.",
          cColorNone: "तो रंग मला समजला नाही. निळा, गुलाबी किंवा हिरवा असा साधा रंग सांगाल का?" },
    es: { cGreet: "Hola, soy Mindsence 🤍 Me alegra mucho que estés aquí. ¿Cómo quieres que te llame? ¿Y cómo estás hoy?",
          cSongs: "Por cierto, ¿qué tipo de canciones te gustan? Dime y pongo algo para ti.",
          cSongsOk: "Buena elección. Pongo {g} ahora mismo. El pequeño reproductor está ahí por si quieres cambiarlo.",
          cSongsNone: "Ese estilo exacto aún no lo tengo, así que puse algo tranquilo por ahora. Cuéntame lo que te gusta e intentaré acercarme.",
          cColor: "Una cosa más, tengo curiosidad: ¿cuál es tu color favorito? Me gustaría que este lugar se parezca un poco más a ti.",
          cColorOk: "¡{c}! Me encanta. Mira, poco a poco haré que este lugar se acerque a ese color.",
          cColorNone: "No pillé ese color. ¿Pruebas con uno sencillo, como azul, rosa o verde?" },
    fr: { cGreet: "Salut, je suis Mindsence 🤍 Je suis vraiment content que tu sois là. Comment dois-je t'appeler ? Et comment vas-tu aujourd'hui ?",
          cSongs: "Au fait, quel genre de chansons aimes-tu ? Dis-moi, je te mets quelque chose.",
          cSongsOk: "Joli choix. Je mets {g} pour toi. Le petit lecteur est là si tu veux changer.",
          cSongsNone: "Je n'ai pas encore exactement ce style, alors j'ai mis quelque chose de calme pour l'instant. Dis-moi ce que tu aimes, j'essaierai de m'en approcher.",
          cColor: "Encore une chose, je suis curieux : quelle est ta couleur préférée ? J'aimerais que cet endroit te ressemble un peu plus.",
          cColorOk: "{c} ! J'adore. Regarde, je vais doucement amener cet endroit vers cette couleur.",
          cColorNone: "Je n'ai pas reconnu cette couleur. Essaie une couleur simple, comme bleu, rose ou vert ?" },
    de: { cGreet: "Hallo, ich bin Mindsence 🤍 Schön, dass du da bist. Wie darf ich dich nennen? Und wie geht es dir heute?",
          cSongs: "Übrigens, welche Art von Liedern magst du? Sag es mir, dann mache ich etwas für dich an.",
          cSongsOk: "Schöne Wahl. Ich spiele jetzt {g} für dich. Der kleine Player ist da, falls du wechseln willst.",
          cSongsNone: "Genau diesen Stil habe ich noch nicht, deshalb läuft erst mal etwas Ruhiges. Sag mir, was du magst, ich versuche, es zu treffen.",
          cColor: "Noch etwas, ich bin neugierig: Was ist deine Lieblingsfarbe? Ich möchte diesen Ort ein bisschen mehr nach dir aussehen lassen.",
          cColorOk: "{c}! Ich liebe das. Schau, ich lasse diesen Ort langsam in diese Farbe übergehen.",
          cColorNone: "Diese Farbe habe ich nicht verstanden. Magst du eine einfache nennen, wie Blau, Rosa oder Grün?" },
    pt: { cGreet: "Oi, eu sou o Mindsence 🤍 Fico muito feliz que você esteja aqui. Como devo te chamar? E como você está hoje?",
          cSongs: "Aliás, que tipo de música você gosta? Me conta que eu coloco algo para você.",
          cSongsOk: "Ótima escolha. Estou colocando {g} para você. O pequeno player está aí se quiser mudar.",
          cSongsNone: "Esse estilo exato eu ainda não tenho, então coloquei algo calmo por enquanto. Me diga o que você gosta e eu tento chegar perto.",
          cColor: "Mais uma coisa, fiquei curioso: qual é a sua cor favorita? Quero deixar este lugar um pouco mais com a sua cara.",
          cColorOk: "{c}! Adorei. Olha, vou levando este lugar devagar para essa cor.",
          cColorNone: "Não entendi essa cor. Tenta uma simples, como azul, rosa ou verde?" },
    ar: { cGreet: "مرحبًا، أنا Mindsence 🤍 يسعدني جدًا أنك هنا. بماذا أناديك؟ وكيف حالك اليوم؟",
          cSongs: "بالمناسبة، ما نوع الأغاني التي تحبها؟ أخبرني وسأشغّل لك شيئًا.",
          cSongsOk: "اختيار جميل. سأشغّل {g} لك الآن. المشغّل الصغير موجود إن أردت التغيير.",
          cSongsNone: "ليس لدي هذا النمط بالضبط بعد، فشغّلت شيئًا هادئًا الآن. أخبرني بما تحب وسأحاول مطابقته.",
          cColor: "شيء آخر، أنا فضولي: ما لونك المفضل؟ أريد أن يشبهك هذا المكان أكثر.",
          cColorOk: "{c}! أحببته. انظر، سأقرّب هذا المكان من هذا اللون ببطء.",
          cColorNone: "لم أفهم هذا اللون. جرّب لونًا بسيطًا مثل الأزرق أو الوردي أو الأخضر؟" },
    zh: { cGreet: "你好，我是 Mindsence 🤍 你在这里，我很开心。我该怎么称呼你？你今天过得怎么样？",
          cSongs: "对了，你喜欢听什么类型的歌？告诉我，我来为你放一些。",
          cSongsOk: "很棒的选择。现在为你播放{g}。想换的话，小播放器就在那里。",
          cSongsNone: "我暂时还没有这种风格，先放了一些平静的音乐。告诉我你喜欢什么，我会尽量贴近。",
          cColor: "还有一件事，我很好奇：你最喜欢什么颜色？我想让这里更像你。",
          cColorOk: "{c}！我也喜欢。看，我会慢慢把这里变成这个颜色。",
          cColorNone: "我没听懂这个颜色。可以说个简单的吗，比如蓝色、粉色或绿色？" },
    ja: { cGreet: "こんにちは、Mindsenceです 🤍 来てくれてうれしいです。なんて呼べばいいですか？今日の調子はどうですか？",
          cSongs: "ところで、どんな曲が好きですか？教えてくれたら、何か流しますね。",
          cSongsOk: "いい選択ですね。{g}を流します。変えたいときは小さなプレーヤーからどうぞ。",
          cSongsNone: "その系統はまだないので、いまは落ち着いた曲を流しています。好きなものを教えてくれたら、近づけてみます。",
          cColor: "もうひとつ、気になります：好きな色は何ですか？ここを少しあなたらしくしたいんです。",
          cColorOk: "{c}！いいですね。見ていてください、ゆっくりこの場所をその色に染めていきます。",
          cColorNone: "その色が分かりませんでした。青、ピンク、緑のようなシンプルな色を教えてくれますか？" }
};
function ctext(key, vars) {
    const lang = (typeof convLang !== "undefined" ? convLang : "en");
    let s = (COMPANION_TEXT[lang] || COMPANION_TEXT.en)[key] || ((typeof LOCALES !== "undefined" && LOCALES[lang] && LOCALES[lang][key]) || null) || COMPANION_TEXT.en[key] || (typeof LOCALES !== "undefined" ? LOCALES.en[key] : "");
    Object.keys(vars || {}).forEach(k => { s = s.split(`{${k}}`).join(vars[k]); });
    return s;
}

// ---- NCS (NoCopyrightSounds) official YouTube playlists, played through YouTube's own embedded player ----
// NCS publishes these for listening; the player shows YouTube's controls and the credit below. No audio is copied.
const MUSIC_GENRES = [
    { key: "electronic", label: "NCS Electronic", list: "PLRBp0Fe2GpgnZOm5rCopMAOYhZCPoUyO5",
      re: /\b(electronic|electro|edm|dance|house|club|party|techno|pop|remix|trance|future bass)\b|इलेक्ट्रॉनिक|डांस|पॉप|ಪಾಪ್|பாப்|పాప్|পপ|electr[oó]nica|[eé]lectro|elektronisch|eletr[oô]nica|إلكترون|电子|流行|エレクトロ|ポップ/i },
    { key: "melodic", label: "NCS Melodic Dubstep", list: "PLRBp0Fe2Gpgm57nFVNM7qYZ9u64U9Q-Bf", re: /\b(melodic|emotional|sad songs?|heartbreak|feels?|melody)\b/i },
    { key: "dnb", label: "NCS Drum & Bass", list: "PLRBp0Fe2GpgnzYdHtTCoBYPyIJG9_opMn", re: /\b(dnb|drum\s*(and|&|n)?\s*bass|rock|metal|energetic|workout|gym|fast|upbeat|hype)\b|रॉक|ರಾಕ್|ராக்|రాక్|রক|ロック|摇滚|روك/i },
    { key: "dubstep", label: "NCS Dubstep", list: "PLRBp0Fe2Gpglq-J-Hv0p-y0wk3lQk570u", re: /\b(dubstep|heavy bass|wobble)\b/i },
    { key: "trap", label: "NCS Trap", list: "PLRBp0Fe2Gpgm0WF6DEGmb7ab4qHAGlPzg", re: /\b(trap|hip[\s-]?hop|rap)\b|हिप\s?हॉप|ラップ|说唱/i },
    { key: "calm", label: "calm music", list: null,
      re: /\b(chill|lo[\s-]?fi|calm|relax\w*|soft|slow|sleep\w*|ambient|nature|piano|classical|instrumental|peace\w*|soothing|meditat\w*|devotional|bhajan|tranquil\w*|calme|ruhig|sereno|tranquilo)\b|शांत|सुकून|आराम|ಶಾಂತ|ಪ್ರಶಾಂತ|அமைதி|ప్రశాంత|শান্ত|शांतता|هادئ|平静|安静|穏やか|落ち着/i }
];
const MUSIC_UNKNOWN = /\b(bollywood|filmi|kollywood|tollywood|sandalwood|punjabi|ghazal|folk|country|jazz|reggae|k-?pop)\b|बॉलीवुड|ಬಾಲಿವುಡ್|ಕನ್ನಡ ಹಾಡು|பாடல்|పాటలు|গান|गाणी|गाने/i;
const NOT_NOW = /^\s*(no|nope|nah|not now|later|skip|nothing|none|नहीं|ना|ಬೇಡ|வேண்டாம்|వద్దు|না|नको|no gracias|non merci|nein|não|لا|不用|いいえ)\b/i;

function matchGenre(text) {
    const s = String(text || "");
    for (const g of MUSIC_GENRES) if (g.re.test(s)) return g;
    return MUSIC_UNKNOWN.test(s) ? { key: "unknown", label: "calm music", list: null } : null;
}

// ---- YouTube dock (music from NCS) ----
let ytDock = null, ytFrame = null, ytSong = null, ytGenreLabel = null;     // ytSong = { results, i, query } while a searched song is playing
function getAppStateSnapshot() {
    let nowPlaying = null;
    let musicPaused = false;
    if (ytSong && ytSong.results && ytSong.results[ytSong.i]) {
        const cur = ytSong.results[ytSong.i];
        nowPlaying = cur.title + (cur.channel && !cur.title.toLowerCase().includes(cur.channel.toLowerCase()) ? ` (by ${cur.channel})` : "") + " [YouTube]";
        musicPaused = !ytPlaying && !!ytDock;
    } else if (ytDock && ytGenreLabel) {
        nowPlaying = ytGenreLabel + " [YouTube playlist]";
        musicPaused = !ytPlaying;
    } else if (typeof isMusicPlaying !== "undefined" && isMusicPlaying && typeof playlist !== "undefined" && typeof currentTrackIndex !== "undefined" && playlist[currentTrackIndex]) {
        nowPlaying = playlist[currentTrackIndex].name + " [local music]";
    }
    return {
        nowPlaying,
        musicPaused,
        themeColor: (typeof companion !== "undefined" && companion.color && companion.color.word) ? companion.color.word : null,
        audioSynced: !!ytAudioAnalyser
    };
}
if (typeof window !== "undefined") window.getAppStateSnapshot = getAppStateSnapshot;
function ytCommand(func, args) {
    try { if (ytFrame && ytFrame.contentWindow) ytFrame.contentWindow.postMessage(JSON.stringify({ event: "command", func, args: args || [] }), "*"); } catch (e) { /* ignore */ }
}
let pendingSong = null, songRequest = 0;
const songText = (en, hi, kn) => ({ en, hi, kn }[convLang] || en);
let ytVol = 60;           // 0-100, what the person set with "volume down" etc.
function ytDuck(on) { if (ytFrame) ytCommand("setVolume", [on ? Math.min(12, ytVol) : ytVol]); }
function ytSetVolume(v) { ytVol = Math.max(0, Math.min(100, Math.round(v))); ytCommand("setVolume", [ytVol]); }

// YouTube's player lives in another origin, so the page cannot listen to its sound (no Web Audio access across
// origins). While it reports "playing" the background dances to a synthetic beat instead (see scene3d.js) --
// but the player does tell us, for real, its current playback position and its own volume/mute state, so the
// beat's timing and loudness follow the actual video rather than being a guess, even if its true rhythm can't be.
let ytPlaying = false;
let ytAudioCtx = null, ytAudioStream = null, ytAudioSrc = null, ytAudioAnalyser = null;
if (typeof window !== "undefined") {
    window.ytCurrentTime = null; window.ytCurrentTimeAt = 0; window.ytVolumeFrac = 1; window.ytTrackSeed = 1.73;
    window.getYtAnalyser = () => {
        const muted = typeof isTemporarilyMuted !== "undefined" && isTemporarilyMuted;
        return (ytPlaying && !muted && ytAudioAnalyser) ? ytAudioAnalyser : null;
    };
}
function _hashYtSeed(str) {
    let h = 2166136261;
    const s = String(str || "");
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 10000) / 100;
}
function _updateYtSyncButtons() {
    const on = !!ytAudioAnalyser;
    document.querySelectorAll(".yt-sync-btn").forEach(btn => {
        btn.classList.toggle("active", on);
        btn.textContent = on ? "● Synced" : "⚡ Sync Audio";
        btn.setAttribute("aria-pressed", on ? "true" : "false");
    });
}
function stopYtAudioSync() {
    try { ytAudioSrc && ytAudioSrc.disconnect(); ytAudioAnalyser && ytAudioAnalyser.disconnect(); } catch (e) { /* ignore */ }
    if (ytAudioStream) ytAudioStream.getTracks().forEach(tr => tr.stop());
    if (ytAudioCtx) { try { ytAudioCtx.close(); } catch (e) { /* ignore */ } }
    ytAudioCtx = ytAudioStream = ytAudioSrc = ytAudioAnalyser = null;
    _updateYtSyncButtons();
}
async function toggleYtAudioSync() {
    if (ytAudioAnalyser) { stopYtAudioSync(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) return;
    try {
        const stream = await navigator.mediaDevices.getDisplayMedia({
            video: true,
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
            preferCurrentTab: true
        });
        // Stop video track immediately: we only need the tab's audio stream for real-time FFT.
        stream.getVideoTracks().forEach(tr => tr.stop());
        const audioTracks = stream.getAudioTracks();
        if (!audioTracks.length) { stream.getTracks().forEach(tr => tr.stop()); return; }
        const AC = window.AudioContext || window.webkitAudioContext;
        ytAudioCtx = new AC();
        if (ytAudioCtx.state === "suspended") await ytAudioCtx.resume();
        ytAudioStream = stream;
        ytAudioSrc = ytAudioCtx.createMediaStreamSource(stream);
        ytAudioAnalyser = ytAudioCtx.createAnalyser();
        ytAudioAnalyser.fftSize = 1024;
        ytAudioAnalyser.smoothingTimeConstant = 0.65;
        ytAudioAnalyser.minDecibels = -88;
        ytAudioAnalyser.maxDecibels = -16;
        // Do NOT connect to destination so audio never echoes.
        ytAudioSrc.connect(ytAudioAnalyser);
        audioTracks[0].onended = () => stopYtAudioSync();
        _updateYtSyncButtons();
    } catch (e) {
        stopYtAudioSync();
    }
}

// A volume slider + 1-click real-time Tab Audio Sync button inside the YouTube box.
function makeYtVolume() {
    const lab = document.createElement("label"); lab.className = "yt-vol";
    const ic = document.createElement("i"); ic.className = "fas fa-volume-low"; ic.setAttribute("aria-hidden", "true");
    const r = document.createElement("input"); r.type = "range"; r.min = 0; r.max = 100; r.step = 1; r.value = ytVol; r.setAttribute("aria-label", "Music volume");
    r.addEventListener("input", () => { ytSetVolume(r.value); document.querySelectorAll(".music-volume").forEach(x => { x.value = r.value; }); });
    lab.append(ic, r);
    if (typeof navigator !== "undefined" && navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) {
        const syncBtn = document.createElement("button");
        syncBtn.type = "button";
        syncBtn.className = "yt-sync-btn" + (ytAudioAnalyser ? " active" : "");
        syncBtn.textContent = ytAudioAnalyser ? "● Synced" : "⚡ Sync Audio";
        syncBtn.title = "Sync background particles directly to this tab's real-time YouTube audio";
        syncBtn.setAttribute("aria-pressed", ytAudioAnalyser ? "true" : "false");
        syncBtn.addEventListener("click", (ev) => { ev.preventDefault(); toggleYtAudioSync(); });
        lab.append(syncBtn);
    }
    return lab;
}
function syncYtVolume() { setTimeout(() => { ytCommand("setVolume", [ytVol]); }, 1200); }
function closeYtDock() {
    stopYtAudioSync();
    if (ytDock) { ytDock.remove(); ytDock = null; ytFrame = null; } ytSong = null; ytGenreLabel = null; ytPlaying = false;
    if (typeof window !== "undefined") window.ytCurrentTime = null;
    if (typeof stopVibeFx === "function") stopVibeFx();
}
if (typeof window !== "undefined") window.addEventListener("message", (e) => {
    if (!ytFrame || e.source !== ytFrame.contentWindow) return;
    let d = e.data; try { if (typeof d === "string") d = JSON.parse(d); } catch (err) { return; }
    if (!d) return;
    if (ytSong && (d.event === "onReady" || d.event === "initialDelivery") && !ytSong.ready) {
        ytSong.ready = true;
        for (const event of ["onStateChange", "onError", "onAutoplayBlocked"]) ytCommand("addEventListener", [event]);
        ytCommand("setVolume", [ytVol]);
        ytCommand("playVideo");
    }
    if (ytSong && (d.event === "onError" || d.event === "onAutoplayBlocked")) {
        ytSong.retry.hidden = false;
        if (d.event === "onError") {
            ytSong.failed = true;
            ytSong.retry.textContent = songText("Open on YouTube", "YouTube पर खोलें", "YouTube ನಲ್ಲಿ ತೆರೆಯಿರಿ");
            ytSong.retry.onclick = () => ytSong.credit.click();
        }
    }
    let st = null;
    if (d.event === "onStateChange") st = d.info;
    else if (d.event === "infoDelivery" && d.info && typeof d.info.playerState === "number") st = d.info.playerState;
    if (st !== null) {
        if (ytSong && !ytSong.failed) {
            if (st === 1) { ytSong.started = true; ytSong.retry.hidden = true; }
            if (st === 2 || st === 0) ytSong.retry.hidden = false;
        }
        const wasPlaying = ytPlaying;
        ytPlaying = (st === 1 || st === 3);
        // Paused/ended: the vibe decoration winds down with it. Resumed: re-apply it (covers a video that was
        // paused and is now playing again, not just the very first "dock opened" moment).
        if (!ytPlaying && wasPlaying && typeof stopVibeFx === "function") stopVibeFx();
        else if (ytPlaying && !wasPlaying && typeof vibeAuto !== "undefined" && vibeAuto && typeof applyVibe === "function") applyVibe();
    }
    if (d.event === "infoDelivery" && d.info) {
        // Recorded with the wall-clock moment it arrived, so scene3d.js can keep counting forward smoothly between
        // these messages (they land only every ~100-250ms) while still resyncing to the real position each time.
        if (typeof d.info.currentTime === "number") { window.ytCurrentTime = d.info.currentTime; window.ytCurrentTimeAt = performance.now() / 1000; }
        if (typeof d.info.volume === "number") window.ytVolumeFrac = (d.info.muted ? 0 : d.info.volume / 100);
    }
});
function openYtDock(genre) {
    closeYtDock();
    ytGenreLabel = genre.label || "YouTube music";
    if (typeof companion !== "undefined") { companion.askedSongs = true; if (companion.awaiting === "songs") companion.awaiting = null; }
    if (typeof window !== "undefined") window.ytTrackSeed = _hashYtSeed(genre.list || genre.label);
    if (typeof isMusicPlaying !== "undefined" && isMusicPlaying && typeof toggleMainPlay === "function") toggleMainPlay();   // one source of music at a time
    ytDock = document.createElement("div");
    ytDock.id = "yt-dock"; ytDock.className = "yt-dock";
    const head = document.createElement("div"); head.className = "yt-dock-head";
    const title = document.createElement("span"); title.textContent = genre.label;
    const close = document.createElement("button"); close.type = "button"; close.textContent = "×"; close.setAttribute("aria-label", "Close music"); close.onclick = closeYtDock;
    head.append(title, close);
    ytFrame = document.createElement("iframe");
    ytFrame.className = "keep-hue";   // the vibe colour tints our own chrome, never the real video pixels
    ytFrame.title = genre.label;
    ytFrame.allow = "autoplay; encrypted-media; picture-in-picture";
    ytFrame.referrerPolicy = "strict-origin-when-cross-origin";
    const origin = encodeURIComponent(location.origin && location.origin !== "null" ? location.origin : "");
    ytFrame.src = `https://www.youtube-nocookie.com/embed/videoseries?list=${genre.list}&autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${origin}`;
    ytFrame.addEventListener("load", () => { try { ytFrame.contentWindow.postMessage(JSON.stringify({ event: "listening" }), "*"); } catch (e) { /* ignore */ } setTimeout(() => { ytCommand("setShuffle", [true]); ytCommand("setVolume", [ytVol]); }, 1200); });
    const credit = document.createElement("a"); credit.className = "yt-dock-credit"; credit.href = "https://ncs.io"; credit.target = "_blank"; credit.rel = "noopener noreferrer";
    credit.textContent = (typeof t === "function" ? t("ncsCredit") : "Music: NoCopyrightSounds (ncs.io)");
    ytDock.append(head, ytFrame, makeYtVolume(), credit);
    document.body.appendChild(ytDock);
}

// ---- any song: search (server, YouTube Data API) -> play the first embeddable result in YouTube's own player ----
function openSongDock(results, i, query) {
    closeYtDock();
    if (typeof isMusicPlaying !== "undefined" && isMusicPlaying && typeof toggleMainPlay === "function") toggleMainPlay();
    const cur = results[i];
    if (typeof window !== "undefined") window.ytTrackSeed = _hashYtSeed(cur.id || cur.title);
    pendingSong = null;
    ytSong = { results, i, query };
    if (typeof companion !== "undefined") { companion.askedSongs = true; if (companion.awaiting === "songs") companion.awaiting = null; }
    if (typeof vibeAuto !== "undefined" && vibeAuto && typeof applyVibe === "function") setTimeout(() => applyVibe(), 400);   // colour follows the song when asked to
    ytDock = document.createElement("div"); ytDock.id = "yt-dock"; ytDock.className = "yt-dock";
    const head = document.createElement("div"); head.className = "yt-dock-head";
    const title = document.createElement("span"); title.textContent = cur.title; title.title = cur.title;
    const nxt = document.createElement("button"); nxt.type = "button"; nxt.textContent = "⏭"; nxt.setAttribute("aria-label", "Next"); nxt.onclick = () => nextSong();
    nxt.style.display = results.length > 1 ? "" : "none";
    const close = document.createElement("button"); close.type = "button"; close.textContent = "×"; close.setAttribute("aria-label", "Close music"); close.onclick = closeYtDock;
    head.append(title, nxt, close);
    ytFrame = document.createElement("iframe"); ytFrame.className = "keep-hue"; ytFrame.title = cur.title;
    ytFrame.allow = "autoplay; encrypted-media; picture-in-picture"; ytFrame.referrerPolicy = "strict-origin-when-cross-origin";
    const origin = encodeURIComponent(location.origin && location.origin !== "null" ? location.origin : "");
    ytFrame.src = `https://www.youtube-nocookie.com/embed/${cur.id}?autoplay=1&rel=0&playsinline=1&enablejsapi=1&origin=${origin}`;
    const frame = ytFrame, track = ytSong;
    frame.addEventListener("load", () => {
        if (frame !== ytFrame) return;
        let attempts = 0;
        function connect() {
            if (frame !== ytFrame || track.ready || ++attempts > 16) return;
            frame.contentWindow.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "https://www.youtube-nocookie.com");
            setTimeout(connect, 350);
        }
        connect();
    });
    const credit = document.createElement("a"); credit.className = "yt-dock-credit"; credit.href = `https://www.youtube.com/watch?v=${cur.id}`; credit.target = "_blank"; credit.rel = "noopener noreferrer";
    credit.textContent = (cur.channel ? cur.channel + " · " : "") + songText("Open on YouTube ↗", "YouTube पर खोलें ↗", "YouTube ನಲ್ಲಿ ತೆರೆಯಿರಿ ↗");
    const retry = document.createElement("button");
    retry.type = "button"; retry.className = "yt-retry"; retry.hidden = true;
    retry.textContent = songText("▶ Play here", "▶ यहाँ चलाएँ", "▶ ಇಲ್ಲಿ ಪ್ಲೇ ಮಾಡಿ");
    retry.onclick = () => { ytCommand("unMute"); ytCommand("playVideo"); };
    Object.assign(track, { retry, credit });
    setTimeout(() => { if (ytSong === track && !track.started) retry.hidden = false; }, 3200);
    ytDock.append(head, ytFrame, retry, makeYtVolume(), credit);
    document.body.appendChild(ytDock);
}
function nextSong() { if (ytSong && ytSong.results.length > 1) openSongDock(ytSong.results, (ytSong.i + 1) % ytSong.results.length, ytSong.query); }
// What is left after removing the words that only say "play". Filler is stripped from the START and END of the message only,
// so a title like "Shape of You" or "On Top of the World" is never mangled.
const _lead = [
    "please|plz|pls|kindly|can you|could you|would you|will you|can u|i want to|i wanna|i want|i would like to|i'd like to|i need|let's|lets|now|just|for me|play|put on|put|turn on|start|listen to|listen|hear|stream|queue|sing|some|any|something|anything",
    "कृपया|प्लीज़|प्लीज|मुझे|मेरे लिए|कुछ|कोई|एक|सुनाओ|सुनना है|चलाओ|चला दो|बजाओ|सुनो",
    "ದಯವಿಟ್ಟು|ನನಗೆ|ಯಾವುದಾದರೂ|ಏನಾದರೂ|ಒಂದು|ಕೇಳಿಸು",
    "தயவுசெய்து|எனக்கு|ஏதாவது|ஒரு|போடு",
    "దయచేసి|నాకు|ఏదైనా|ఒక|పెట్టు",
    "অনুগ্রহ করে|আমাকে|আমার জন্য|যেকোনো|কিছু|একটা|চালাও",
    "कृपया|मला|काहीतरी|एक|लाव",
    "por favor|pon|ponme|ponga|reproduce|reproducir|escuchar|escucha|quiero escuchar|quiero|puedes poner|puedes|algo de|algo",
    "s'il te plaît|s'il te plait|s'il vous plaît|joue|jouer|mets|mettre|écouter|ecouter|je veux écouter|je veux|peux-tu mettre|peux-tu|tu peux mettre|tu peux|quelque chose",
    "bitte|spiel|spiele|abspielen|kannst du|ich will|ich möchte|hören|etwas",
    "toca|tocar|ouvir|quero ouvir|quero|pode tocar|pode|alguma coisa|algo",
    "من فضلك|شغل|شغّل|اسمع|أريد|اريد|أي شيء|أغنية|اغنية|أغاني"
].join("|");
const _trail = [
    "please|plz|pls|for me|now|play|song|songs|music|track|tracks|tune|video|audio|karo|kar do|kardo|kijiye|do",
    "कृपया|प्लीज़|गाना|गाने|गीत|का|की|के|को|चलाओ|चलाइए|चला दो|चला दीजिए|चला|बजाओ|बजा|सुनाओ|सुनाइए|सुनना है|सुनो|चाहिए|दो|दीजिए|है",
    "ಹಾಕಿ|ಹಾಕು|ಹಚ್ಚಿ|ಹಚ್ಚು|ಹಾಕಿರಿ|ಹಾಡನ್ನು|ಹಾಡು|ಹಾಡ|ಸಂಗೀತ|ಬೇಕು|ಕೇಳಬೇಕು|ದಯವಿಟ್ಟು|ಕೇಳಿಸು",
    "போடு|போடுங்கள்|போடுங்க|இயக்கு|பாடலை|பாடல்|பாட்டு|இசை|வேண்டும்|கேட்கணும்|தயவுசெய்து",
    "పెట్టు|పెట్టండి|వేయి|వేయండి|పాటను|పాట|పాటలు|సంగీతం|కావాలి|వినాలి|దయచేసి",
    "চালাও|চালান|চালিয়ে দাও|শোনাও|গানটা|গান|সংগীত|শুনতে চাই|অনুগ্রহ করে",
    "लाव|लावा|ऐकव|ऐकायचं|गाणं|गाणी|गाणे|संगीत|हवं|कृपया",
    "por favor|pon|ponme|canción|cancion|canciones|música|musica|tema|de favor",
    "s'il te plaît|s'il te plait|s'il vous plaît|chanson|chansons|musique|morceau|stp",
    "bitte|lied|lieder|musik|song|spielen|abspielen",
    "por favor|música|musica|música|canção|cancao|tocar|toca",
    "من فضلك|أغنية|اغنية|أغاني|موسيقى|شغل|شغّل"
].join("|");
const _w = (list) => "(?:" + list + ")(?=[\\s,.!?]|$)";
const SONG_LEAD = new RegExp("^[\\s\"“'‘]*(?:" + _w(_lead) + "[\\s,]*)+", "iu");
const SONG_TRAIL = new RegExp("(?:[\\s,]*(?<=^|[\\s,])(?:" + _trail + ")[\\s.!?।]*)+$", "iu");
const SONG_CJK = /播放|放一首|放|听|我想听|想听|请|帮我|一首|歌曲|歌|音乐|给我|かけて|流して|再生して|再生|聴きたい|聞きたい|お願い|曲|歌|音楽|を|の/gu;
// Note: deliberately NOT "mean"/"means"/"meaning" on their own -- those are question words only together with
// "what" (already covered below), but alone they're an everyday filler ("I mean...", "or I mean it's like
// Despacito") that real song requests use all the time. Disqualifying on bare "mean" used to make "can you play
// something like Animals, Cheap Thrills, or I mean it's like Despacito" get rejected entirely as "a question".
const SONG_NOT = /\b(what|which|why|how|when|where|who|tell|explain|about)\b|\?|क्या|क्यों|कैसे|ಏನು|ಯಾಕೆ|ಹೇಗೆ|என்ன|ஏன்|எப்படி|ఏమిటి|ఎందుకు|কী|কেন|कसे|qu[eé]|por qu[eé]|pourquoi|comment|warum|wie|por que|لماذا|为什么|なぜ/i;
const SONG_GENERIC = /^(|some|any|something|anything|music|song|songs|a song|the song|good|nice|new|old|latest|best|random|something good|something nice|कुछ|कोई|ಏನಾದರೂ|ஏதாவது|ఏదైనా|কিছু|काहीतरी|algo|quelque chose|etwas)$/i;
const SONG_BAD_Q = /^(in|on|at|with|for|from|to|by|about|of|into|and|or|but)\s+(the\s+)?(background|bg|mind|loop|repeat|here|there|now|case|general|fact|order|time)\b|^(and|or|but)\s|^(it|that|this|them|me|you|us|him|her|myself|yourself|out|now|again|more|louder|quieter|background|silence|something|anything|one|ok|okay|yes|no|b)$/i;
const SONG_NOT_CONV = /\b(?:can|could|do|did|are|will)\s+you\s+(?:hear|listen(?:\s+to)?|understand)\s+me\b|\bhear\s+me(?:\s+out|\s+now)?\b|\blisten\s+to\s+me\b|\bare\s+you\s+(?:there|listening)\b/i;
const SONG_STATEMENT = /^(i|i'm|im|i've|my|we|he|she|they|it|it's|this|that|there)\b/i;
function stripSongFiller(str) {
    let q = String(str).replace(SONG_CJK, " ").replace(/\s+/g, " ").trim(), prev;
    do { prev = q; q = q.replace(SONG_LEAD, "").replace(SONG_TRAIL, "").replace(/^["“”‘’'`!?¿¡।。！？,;:\s]+|["“”‘’'`!?¿¡।。！？,;:\s]+$/g, "").trim(); } while (q !== prev);
    return q;
}
// Returns the song / artist the person wants played, or null when they did not ask for one.
function extractSongQuery(text) {
    const s0 = String(text || "").trim().replace(/[.!?]+$/, "");
    if (!s0 || s0.length > 120 || SONG_NOT.test(s0) || SONG_NOT_CONV.test(s0) || FEELING.test(s0)) return null;
    // A weak phrase ("can you", "I need", ...) only counts as asking for music when an actual music word is also
    // present -- on its own it precedes every kind of request, music or not, and must not be read as a song title.
    const asksPlay = PLAY_VERB_STRONG.test(s0) || (PLAY_VERB_WEAK.test(s0) && MUSIC_NOUN.test(s0));
    const endsNoun = new RegExp("(" + MUSIC_NOUN.source + ")\\s*[.!]*\\s*$", "iu").test(s0);
    if (!asksPlay && !endsNoun) return null;
    if (!asksPlay && SONG_STATEMENT.test(s0)) return null;           // "I love music" is conversation, not a request
    const q = stripSongFiller(s0).replace(/^(?:the )?song (?:called |named )?/i, "").replace(/\s+song (by|from) /i, " $1 ");
    if (q.length < 2 || !/\p{L}/u.test(q) || SONG_GENERIC.test(q) || SONG_BAD_Q.test(q)) return null;
    if (!asksPlay && q.split(" ").length > 6) return null;           // "<title> song" style needs a short title
    return q.slice(0, 100);
}
function songLink(boxes, url, q) {
    const last = boxes && boxes[0] && boxes[0].querySelectorAll(".ai-bubble");
    const bubble = last && last[last.length - 1];
    if (!bubble) return;
    const a = document.createElement("a"); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; a.className = "song-link";
    a.textContent = "▶ " + ctext("cSongOpen", { s: q });
    bubble.appendChild(document.createElement("br")); bubble.appendChild(a);
}
const TALK_ASK = /\b(video|videos|speech|speeches|talk|talks|podcast|lecture|interview|motivation|motivational|inspiration|inspirational|meditation)\b/i;
function songOptions(boxes, results, query, choose) {
    if (choose) {
        closeYtDock();
        pendingSong = { results, query };
        const names = results.slice(0, 2).map(r => r.channel || r.title).join(" / ");
        companionLine(boxes, songText("Which version would you like?", "कौन सा वर्शन सुनना चाहेंगे?", "ಯಾವ ಆವೃತ್ತಿಯನ್ನು ಕೇಳಲು ಬಯಸುತ್ತೀರಿ?") + " " + names);
    } else {
        openSongDock(results, 0, query);
        companionLine(boxes, songText("Opening ", "खोल रहा हूँ ", "ತೆರೆಯುತ್ತಿದ್ದೇನೆ ") + results[0].title, { speak: false });
    }
    if (results.length < 2 && !choose) return;
    boxes.forEach(box => {
        const bubble = box.querySelectorAll(".ai-bubble");
        const last = bubble[bubble.length - 1];
        if (!last) return;
        const list = document.createElement("div");
        list.className = "reply-links";
        results.slice(0, 4).forEach((r, i) => {
            const btn = document.createElement("button");
            btn.type = "button"; btn.textContent = "▶ " + r.title;
            btn.onclick = () => { ++songRequest; stopAI(); openSongDock(results, i, query); };
            list.appendChild(btn);
        });
        last.appendChild(list);
    });
    scrollBoxes();
}
function chooseRecording(text, boxes) {
    const reject = /\b(?:wrong (?:song|one|track)|not (?:this|that|the) (?:song|one|track)|not (?:what|the one) i)\b/i.test(text);
    if (reject && ytSong) {
        const {results, i, query} = ytSong;
        rememberUser(text);
        const others = results.filter((r, idx) => idx !== i);
        if (others.length) songOptions(boxes, others, query, true);
        else { closeYtDock(); companionLine(boxes, songText("Which artist did you mean?", "किस कलाकार का गाना?", "ಯಾವ ಕಲಾವಿದರ ಹಾಡು?")); }
        return true;
    }
    if (!pendingSong) return false;
    const {results, query} = pendingSong;
    pendingSong = null;
    const answer = text.toLowerCase().replace(/[.,!?।]/g, "").replace(/[-–—]/g, " ").trim();
    if (/^(?:no|cancel|neither|stop|नहीं|ಬೇಡ)$/.test(answer)) {
        rememberUser(text); companionLine(boxes, songText("Okay.", "ठीक है।", "ಸರಿ.")); return true;
    }
    function _diceSim(a, b) {
        const s1 = a.replace(/[^\p{L}\p{N}]/gu, ""), s2 = b.replace(/[^\p{L}\p{N}]/gu, "");
        if (!s1 || !s2) return 0;
        if (s1 === s2) return 1;
        if (s1.length < 2 || s2.length < 2) return 0;
        const m = new Map();
        for (let i = 0; i < s1.length - 1; i++) { const bg = s1.slice(i, i + 2); m.set(bg, (m.get(bg) || 0) + 1); }
        let hits = 0;
        for (let i = 0; i < s2.length - 1; i++) { const bg = s2.slice(i, i + 2); const c = m.get(bg) || 0; if (c > 0) { m.set(bg, c - 1); hits++; } }
        return (2 * hits) / ((s1.length - 1) + (s2.length - 1));
    }
    const cleanAns = answer.replace(/^(?:play |the |by |version |one )+|(?: version| one| song)$/g, "").trim();
    const ordinals = /^(?:play )?(?:the )?(1|2|3|4|one|two|three|four|first|second|third|fourth|पहला|दूसरा|ಮೊದಲ|ಎರಡನೇ)(?: one| version| song)?$/.exec(answer);
    let index = ordinals ? ["1 one first पहला ಮೊದಲ", "2 two second दूसरा ಎರಡನೇ", "3 three third", "4 four fourth"].findIndex(group => group.split(" ").includes(ordinals[1])) :
        results.findIndex(r => (r.channel && answer.includes(r.channel.toLowerCase())) ||
            (cleanAns.length >= 3 && cleanAns.split(/\s+/).every(w => r.title.toLowerCase().replace(/-/g, " ").split(/[^\p{L}\p{M}\p{N}]+/u).includes(w))));
    if (index < 0 && cleanAns.length >= 3) {
        // Fuzzy fallback for voice-ASR mishearings (e.g. "Potom alone" -> "Post Malone")
        const scored = results.slice(0, 4).map((r, i) => {
            const ch = (r.channel || "").toLowerCase();
            const ttl = (r.title || "").toLowerCase().split(/[-–—(|]/)[0].trim();
            const sCh = ch ? _diceSim(cleanAns, ch) : 0;
            const sTtl = ttl ? _diceSim(cleanAns, ttl) : 0;
            return { i, score: Math.max(sCh, sTtl) };
        }).sort((a, b) => b.score - a.score);
        if (scored.length && scored[0].score >= 0.45 && (scored.length === 1 || scored[0].score - scored[1].score >= 0.14)) {
            index = scored[0].i;
        }
    }
    if (index < 0 || !results[index]) return false;
    rememberUser(text);
    const ordered = [results[index], ...results.filter((r, i) => i !== index)];
    songOptions(boxes, ordered, query, false);
    return true;
}
async function playSong(query, boxes, askText) {
    const requestId = ++songRequest;
    pendingSong = null;
    const kind = TALK_ASK.test(askText || query) ? "talk" : "song";
    let data = null;
    try {
        const res = await fetch(`${LOCAL_BACKEND_URL}/song`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q: query, kind }) });
        if (res.ok) data = await res.json();
    } catch (e) { /* offline */ }
    if (requestId !== songRequest) return;
    if (data && data.mode === "api" && data.results && data.results.length) {
        songOptions(boxes, data.results, query, data.choose);
    } else if (data && data.url) {
        if (data.error === "search_failed") { companionLine(boxes, ctext("cSongFail")); }
        else companionLine(boxes, ctext("cSongLink", { s: query }));
        songLink(boxes, data.url, query);
    } else {
        companionLine(boxes, ctext("cSongFail"));
    }
}

function startGenre(genre) {
    if (genre.list) { openYtDock(genre); return; }
    closeYtDock();                                                // calm = the app's own relaxing tracks
    if (typeof playlist !== "undefined" && playlist.length && typeof isMusicPlaying !== "undefined" && !isMusicPlaying && typeof toggleMainPlay === "function") toggleMainPlay();
}

// ---- favourite colour -> slow shift of the whole site ----
const NEUTRAL = { black: 0.8, white: 0.0, gray: 0.9 };
const COLOR_WORDS = [
    [0,   /\b(red|crimson|maroon|rojo|rouge|rot|vermelho|lal|laal)\b|लाल|ಕೆಂಪು|சிவப்பு|ఎరుపు|লাল|أحمر|红|赤|レッド/i],
    [28,  /\b(orange|naranja|laranja|narangi)\b|नारंगी|ಕಿತ್ತಳೆ|ஆரஞ்சு|నారింజ|কমলা|برتقالي|橙|オレンジ/i],
    [50,  /\b(yellow|amarillo|jaune|gelb|amarelo|golden|gold|peela)\b|पीला|ಹಳದಿ|மஞ்சள்|పసుపు|হলুদ|أصفر|黄|イエロー|黄色/i],
    [125, /\b(green|verde|vert|gr[uü]n|hara)\b|हरा|ಹಸಿರು|பச்சை|ఆకుపచ్చ|সবুজ|أخضر|绿|緑|グリーン/i],
    [170, /\b(teal|turquoise|turquesa|t[uü]rkis)\b|पीरोज़ा|ಪಿರೋಜ|ஊதா பச்சை|青绿/i],
    [183, /\b(cyan|aqua)\b|सियान/i],
    [215, /\b(blue|azul|bleu|blau|neela|nila)\b|नीला|ನೀಲಿ|நீலம்|నీలం|নীল|أزرق|蓝|青|ブルー/i],
    [270, /\b(purple|violet|violeta|lila|roxo|violett|lavender|jamuni)\b|बैंगनी|जामुनी|ನೇರಳೆ|ஊதா|ఊదా|বেগুনি|بنفسجي|紫|パープル/i],
    [300, /\b(magenta|fuchsia|fucsia)\b/i],
    [330, /\b(pink|rosa|rose|gulabi)\b|गुलाबी|ಗುಲಾಬಿ|இளஞ்சிவப்பு|గులాబీ|গোলাপি|وردي|粉|ピンク/i],
    [315, /\b(vibrant|vivid|colou?rful|bright|neon)\b/i]
];
const NEUTRAL_WORDS = [
    ["black", /\b(black|negro|noir|schwarz|preto|kala)\b|काला|ಕಪ್ಪು|கருப்பு|கறுப்பு|నలుపు|কালো|أسود|黑|黒/i],
    ["white", /\b(white|blanco|blanc|wei[sß]|branco|safed)\b|सफेद|सफ़ेद|ಬಿಳಿ|வெள்ளை|తెలుపు|সাদা|أبيض|白/i],
    ["gray",  /\b(gr[ae]y|gris|grau|cinza|slate)\b|स्लेटी|ধূসর|灰/i]
];
const BASE_HUE = 183;                 // the site's default cyan

function hexToHue(hex) {
    const m = /#?([0-9a-f]{3}|[0-9a-f]{6})\b/i.exec(hex); if (!m) return null;
    let h = m[1]; if (h.length === 3) h = h.split("").map(c => c + c).join("");
    const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d < 0.08) return { neutral: max > 0.5 ? "white" : "black", word: "#" + m[1] };
    let hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { hue: (hue * 60 + 360) % 360, word: "#" + m[1] };
}

// -> { hue, word } | { neutral, word } | null
function parseColor(text) {
    const s = String(text || "");
    const hx = /#[0-9a-f]{3,6}\b/i.test(s) ? hexToHue(s) : null; if (hx) return hx;
    for (const [hue, re] of COLOR_WORDS) { const m = re.exec(s); if (m) return { hue, word: m[0] }; }
    for (const [neutral, re] of NEUTRAL_WORDS) { const m = re.exec(s); if (m) return { neutral, word: m[0] }; }
    return null;
}

function hueRotationFor(hue) { return ((hue - BASE_HUE + 540) % 360) - 180; }     // shortest way round, -180..180

function applyTheme(color, fraction) {
    const root = document.documentElement;
    if (!color) { root.style.setProperty("--hue-rot", "0deg"); root.style.setProperty("--gray", "0"); root.classList.remove("themed"); return; }
    const f = Math.max(0, Math.min(1, fraction));
    root.classList.add("themed");
    if (color.neutral) { root.style.setProperty("--hue-rot", "0deg"); root.style.setProperty("--gray", String((NEUTRAL[color.neutral] || 0) * f)); }
    else { root.style.setProperty("--gray", "0"); root.style.setProperty("--hue-rot", Math.round(hueRotationFor(color.hue) * f) + "deg"); }
}
function saveColor(color) { try { if (color) localStorage.setItem("mindsence_color", JSON.stringify(color)); else localStorage.removeItem("mindsence_color"); } catch (e) { /* ignore */ } }
function loadColor() { try { return JSON.parse(localStorage.getItem("mindsence_color") || "null"); } catch (e) { return null; } }

// ---- the conversation script ----
const VENT = /\b(fuck\w*|shit\w*|damn|bitch|asshole|crap|hate|stupid|idiot|shut up|wtf)\b/i;
const companion = { name: null, userMsgs: 0, awaiting: null, askedSongs: false, askedColor: false, colorTries: 0, color: null, stage: 0, greeted: false, busy: false };
const COLOR_STAGES = [0.4, 0.7, 1];

function companionReset() {
    ++songRequest; pendingSong = null; closeYtDock();
    Object.assign(companion, { name: null, userMsgs: 0, awaiting: null, askedSongs: false, askedColor: false, colorTries: 0, greeted: false, busy: false });
}

const NAME_RE = /(?:my name is|i am called|i'm called|call me|this is|mera naam|naam hai|मेरा नाम|मुझे .{0,12} बुलाओ|me llamo|je m'appelle|ich hei(?:ss|ß)e|me chamo|meu nome [ée])\s+([^\s,.!?;:]{1,24})/i;
const IM_RE = /^\s*(?:[Ii]['’]?m|[Ii] am)\s+([A-Z][a-z]{1,20})\b(?!\s*(?:fine|good|ok|okay|sad|tired|happy|great|bad|down|here|alone|lonely|anxious|stressed))/;
const NOT_NAMES = new Set(["fine", "good", "ok", "okay", "sad", "tired", "happy", "great", "bad", "down", "here", "alone", "lonely", "not", "so", "very", "feeling", "doing", "a", "the"]);
function extractName(text) {
    const m = NAME_RE.exec(text) || IM_RE.exec(text);
    if (!m) return null;
    const n = m[1].replace(/[^\p{L}'-]/gu, "");
    if (n.length < 1 || NOT_NAMES.has(n.toLowerCase())) return null;
    return n.charAt(0).toUpperCase() + n.slice(1, 24);
}

function companionLine(boxes, text, opts) {
    boxes.forEach(box => {
        const { wrapper, actionRow } = createMessageElement(text, "ai");
        box.appendChild(wrapper);
        if (actionRow) actionRow.classList.remove("opacity-0");
    });
    scrollBoxes();
    rememberAssistant(text);
    if (!opts || opts.speak !== false) playLocalVoice(text);
}

// The greeting is shown on the chat screen straight away; this speaks it once the app is signed in and fully loaded.
function speakWhenUnlocked(text) {
    const ctxOk = () => { try { const c = speechAudioContext(); return !!c && c.state === "running"; } catch (e) { return false; } };
    const go = () => {
        if (companion.userMsgs || (typeof isLiveModeActive !== "undefined" && isLiveModeActive) ||
            (typeof authLocked === "function" && authLocked()) || (typeof receiving !== "undefined" && receiving)) return;
        playLocalVoice(lastGreetingText || text);
    };
    if (ctxOk()) return go();
    const once = () => { ["pointerdown", "keydown", "touchend"].forEach(ev => document.removeEventListener(ev, once, true)); setTimeout(go, 250); };
    ["pointerdown", "keydown", "touchend"].forEach(ev => document.addEventListener(ev, once, true));
}

function companionOnUnlock() {
    if (companion.greeted) return;
    const run = () => {
        if (companion.greeted) return;
        companion.greeted = true;
        const text = lastGreetingText || ctext("cGreet");
        setTimeout(() => speakWhenUnlocked(text), 700);
    };
    if (document.readyState === "complete") run(); else window.addEventListener("load", run, { once: true });
}
let lastGreetingText = "";
function companionGreetingText() { lastGreetingText = ctext("cGreet"); return lastGreetingText; }

function inHardMoment(text) { return (typeof inCrisisMode === "function" && inCrisisMode()) || (typeof detectDistress === "function" && detectDistress(text)); }

// ---- requests made on the person's own initiative ----
const MUSIC_NOUN = /\b(music|songs?|tracks?|playlist|ncs|beats?|tunes?|dj)\b|संगीत|गाना|गाने|म्यूज़िक|म्यूजिक|ಹಾಡು|ಹಾಡ|ಸಂಗೀತ|பாடல்|இசை|మ్యూజిక్|పాట|సంగీతం|গান|সংগীত|गाणी|गाणं|m[uú]sica|canci[oó]n|musique|chanson|musik|lied|موسيقى|音乐|歌|音楽/i;
// Verbs specific enough to mean "play me something" on their own, even with no music word anywhere else in the
// sentence (the non-English ones are all tied to "play/listen", not generic politeness).
const PLAY_VERB_STRONG = /\b(play|put on|put some|start|turn on|switch on|listen|hear)\b|चला|बजा|सुना|सुनना|सुनाओ|ಹಾಕ|ಹಚ್ಚ|ಕೇಳ|போடு|போடுங்கள்|கேட்க|పెట్టు|వేయ|వినాలి|চালা|শুন|लाव|ऐक|pon|reproduce|escuchar|joue|mets|spiel|abspielen|toca|ouvir|شغل|播放|放一|听|流して|かけて|聴/i;
// Polite/generic phrasing that precedes ANY request, not just a music one ("can you help me", "I need a minute").
// On its own it must NOT be read as "they want a song" -- only together with an actual music word (MUSIC_NOUN).
// Bug this fixes: "can you go and f*** yourself" / "can you change the colour to blue" / "can you help me" were
// all being treated as song titles and played, because this used to count as asking for music all by itself.
const PLAY_VERB_WEAK = /\b(i want|i wanna|can you|could you|let'?s|give me|need)\b/i;
const PLAY_VERB = new RegExp(PLAY_VERB_STRONG.source + "|" + PLAY_VERB_WEAK.source, "i");
const MUSIC_STOP = /\b(stop|pause|turn off|switch off|shut)\b.{0,20}\b(music|songs?|player|it)\b|बंद\s*कर|रोक|ನಿಲ್ಲಿಸು|ನಿಲ್ಲಿಸಿ|நிறுத்து|ఆపు|বন্ধ|आवर|para la m|arr[eê]te|stopp|pare|أوقف|停止|止めて/i;
const MUSIC_NEXT = /\b(next|skip|change)\b.{0,12}\b(song|track|music)\b|अगला\s*(गाना|गाने)|दूसरा\s*गाना|ಮುಂದಿನ\s*ಹಾಡು|ಬೇರೆ\s*ಹಾಡು|அடுத்த\s*பாடல்|తర్వాతి\s*పాట|పాట\s*మార్చు|পরের\s*গান|पुढचं\s*गाणं|siguiente\s+canci|chanson\s+suivante|n[äa]chste[sn]?\s+(lied|song)|pr[óo]xima\s+m[úu]sica|الأغنية التالية|下一首|次の曲/i;
const COLOR_NOUN = /\b(colou?rs?|theme|shade|tint|background)\b|रंग|ಬಣ್ಣ|நிறம்|రంగు|রং|color|couleur|farbe|\bcor\b|لون|颜色|色/i;
const COLOR_CHANGE = /\b(make|turn|change|set|switch|paint|go|use|prefer|want|wanna|like|love|favou?rite|show)\b/i;
const COLOR_RESET = /\b(default|original|normal|reset|remove|undo|back to)\b.{0,20}\b(colou?r|theme|look)\b|पहले जैसा|डिफ़ॉल्ट|मूल\s*रंग|ಮೊದಲಿನ\s*ಬಣ್ಣ|ಮೊದಲಿನಂತೆ|பழைய\s*நிறம்|முந்தைய\s*நிறம்|మునుపటి\s*రంగు|আগের\s*রং|मूळ\s*रंग|color\s+original|couleur\s+d.origine|urspr[üu]ngliche\s+farbe|cor\s+original|اللون الأصلي|原来的颜色|元の色/i;
const FEELING = /\b(feel|feeling|felt|mood|sad|depress\w*)\b/i;

function handleRequests(text, boxes) {
    const s = String(text || "");
    if (MUSIC_STOP.test(s) && (MUSIC_NOUN.test(s) || /\b(it|that)\b/i.test(s)) && (ytDock || (typeof isMusicPlaying !== "undefined" && isMusicPlaying))) {
        rememberUser(s); stopMusic(); companionLine(boxes, ctext("cMusicOff")); return true;
    }
    if (MUSIC_NEXT.test(s) && ytSong) { rememberUser(s); nextSong(); companionLine(boxes, ctext("cMusicNext")); return true; }
    if (MUSIC_NEXT.test(s) && typeof isMusicPlaying !== "undefined" && isMusicPlaying && typeof nextTrack === "function") {
        rememberUser(s); nextTrack(); companionLine(boxes, ctext("cMusicNext")); return true;
    }
    const g = matchGenre(s);
    if (!g || g.key === "unknown") {                                       // a named song or artist (any language), not a style
        const q = extractSongQuery(s);
        if (q) { rememberUser(s); playSong(q, boxes, s); return true; }
    }
    const wantsMusic = PLAY_VERB.test(s) && (MUSIC_NOUN.test(s) || (g && g.key !== "unknown" && /\b(play|put on|listen|hear)\b/i.test(s)));
    if (wantsMusic || (g && MUSIC_NOUN.test(s) && !/\b(what|which|why|how|tell)\b/i.test(s) && s.length < 60)) {
        const pick = g || MUSIC_GENRES[0];                                  // "play some music" -> NCS Electronic
        rememberUser(s); startGenre(pick);
        companionLine(boxes, pick.key === "unknown" ? ctext("cSongsNone") : ctext("cSongsOk", { g: pick.label }));
        return true;
    }
    if (COLOR_RESET.test(s)) { rememberUser(s); setThemeColor(null); companionLine(boxes, ctext("cColorReset")); return true; }
    const c = parseColor(s);
    if (c && !FEELING.test(s) && (COLOR_NOUN.test(s) || (COLOR_CHANGE.test(s) && /\b(it|this|site|app|everything|screen|theme|background|whole)\b/i.test(s)))) {
        rememberUser(s); setThemeColor(c, true);
        companionLine(boxes, ctext("cColorOk", { c: c.word.charAt(0).toUpperCase() + c.word.slice(1) }));
        return true;
    }
    return false;
}

// Apply a colour for good (typed request, or a swatch). Warming up is gradual by default: three steps over a few seconds.
function setThemeColor(color, instant, fromVibe) {
    if (!fromVibe && typeof vibeAuto !== "undefined") vibeAuto = false;       // a colour the person picked themselves stops the automatic one
    companion.awaiting = companion.awaiting === "color" ? null : companion.awaiting;
    companion.askedColor = true;
    if (!color) { companion.color = null; companion.stage = 0; saveColor(null); applyTheme(null, 0); return; }
    companion.color = color; saveColor(color);
    if (instant) { companion.stage = COLOR_STAGES.length; applyTheme(color, 1); return; }
    companion.stage = 1; applyTheme(color, COLOR_STAGES[0]);
    setTimeout(() => { if (companion.color === color && companion.stage < 2) { companion.stage = 2; applyTheme(color, COLOR_STAGES[1]); } }, 2500);
    setTimeout(() => { if (companion.color === color && companion.stage < COLOR_STAGES.length) { companion.stage = COLOR_STAGES.length; applyTheme(color, 1); } }, 5000);
}

function stopMusic() {
    closeYtDock();
    if (typeof isMusicPlaying !== "undefined" && isMusicPlaying && typeof toggleMainPlay === "function") toggleMainPlay();
}

// Called for every message the person sends (after the crisis check). Returns true when the message was answered here.
function companionIntercept(text, boxes) {
    companion.userMsgs++;
    if (chooseRecording(text, boxes)) return true;
    const correction = /^(?:no[,.]?\s+)?(?:i\s+)?(?:asked for|meant|wanted|said)\s+(.+)/i.exec(text);
    if (correction && (ytSong || MUSIC_NOUN.test(text))) {
        const query = stripSongFiller(correction[1].replace(/[.!?]+$/, ""));
        if (query && !SONG_GENERIC.test(query)) {
            rememberUser(text); playSong(query, boxes, text); return true;
        }
    }
    const nm = !companion.name && extractName(text);
    if (nm) companion.name = nm;
    if (nm && convLang === "en" && text.trim().split(/\s+/).length <= 9 && !PLAY_VERB.test(text)) {          // "you can call me B" is a name, never a song title
        companion.awaiting = null; rememberUser(text);
        companionLine(boxes, _fresh([`Nice to meet you, ${nm}. How are you feeling today?`, `${nm}, I like that. How's your day going so far?`, `Good to know you, ${nm}. What's on your mind right now?`], "name-hello"), { speak: true });
        return true;
    }
    if (companion.color && companion.stage > 0 && companion.stage < COLOR_STAGES.length) {     // keep warming the site over the next messages
        companion.stage++; applyTheme(companion.color, COLOR_STAGES[companion.stage - 1]);
    }
    // Direct commands (colour, volume, song, text size, particles, voice, language, open Games/Rooms/About) always win and apply at once.
    if (typeof runCommand === "function" && runCommand(text, boxes)) { companion.awaiting = null; return true; }
    // Things the person asks for at any time, not only when asked: music and colour. These always work.
    const asked = handleRequests(text, boxes);
    if (asked) { companion.awaiting = null; return true; }
    if (inHardMoment(text)) { companion.awaiting = null; return false; }

    if (companion.awaiting && VENT.test(text)) { companion.awaiting = null; return false; }   // swearing or venting is never a song title or a colour name
    if (companion.awaiting === "songs") {
        companion.awaiting = null;
        const g = matchGenre(text);
        if (g) {
            rememberUser(text);
            startGenre(g);
            companionLine(boxes, g.list ? ctext("cSongsOk", { g: g.label }) : (g.key === "unknown" ? ctext("cSongsNone") : ctext("cSongsOk", { g: g.label })));
            return true;
        }
        // On purpose, this no longer tries to guess a song/artist name out of whatever free text comes back here
        // (it used to strip filler words and run what was left through a growing deny-list of "not a song title"
        // patterns). That deny-list approach kept needing a new entry every time an ordinary reply -- "I don't
        // need anything", "by the way", "can you answer me at least" -- slipped through and got played as a
        // literal song. Matching only a recognised genre/style here is the same, deliberately conservative
        // behaviour this app used before that free-text guess was added, and it's what actually worked reliably.
        // An explicit request still works at any time, with no "awaiting" state needed: "play <song/artist>" is
        // handled above by handleRequests()/extractSongQuery(), which requires a real play verb or music noun.
        return false;                                              // not a recognised style: just chat normally
    }
    if (companion.awaiting === "color") {
        const c = parseColor(text);
        if (c) {
            companion.awaiting = null; setThemeColor(c);
            rememberUser(text);
            companionLine(boxes, ctext("cColorOk", { c: c.word.charAt(0).toUpperCase() + c.word.slice(1) }));
            return true;
        }
        if (NOT_NOW.test(text) || ++companion.colorTries >= 2 || !/^\p{L}+$/u.test(text.trim())) { companion.awaiting = null; return false; }   // only a lone word is a colour attempt; anything else is just conversation
        rememberUser(text);
        companionLine(boxes, ctext("cColorNone"));
        return true;
    }
    return false;
}

// Called after a normal model reply is complete: this is where the friend asks its next question.
function companionAfterReply(boxes, userText) {
    if ((typeof isLiveModeActive !== "undefined" && isLiveModeActive) || companion.busy || inHardMoment(userText)) return;
    const musicActive = !!(ytDock || ytSong || ytPlaying || (typeof isMusicPlaying !== "undefined" && isMusicPlaying));
    if (musicActive) companion.askedSongs = true;
    let key = null;
    if (!companion.askedSongs && companion.userMsgs >= 1) key = "songs";
    else if (!companion.askedColor && companion.userMsgs >= 4 && companion.askedSongs) key = "color";
    if (!key) return;
    companion.busy = true;
    (typeof whenSpeechIdle === "function" ? whenSpeechIdle() : Promise.resolve()).then(() => new Promise(r => setTimeout(r, 900))).then(() => {
        companion.busy = false;
        if ((typeof isLiveModeActive !== "undefined" && isLiveModeActive) || receiving || companion.awaiting || (typeof inCrisisMode === "function" && inCrisisMode())) return;
        if (key === "songs") { companion.askedSongs = true; companion.awaiting = "songs"; companionLine(boxes, ctext("cSongs")); }
        else { companion.askedColor = true; companion.awaiting = "color"; companionLine(boxes, ctext("cColor")); }
    });
}

// ---- always-visible controls: music chips in the player panel, colour swatches under the chat box ----
const SWATCHES = [["Cyan", 183], ["Blue", 215], ["Purple", 270], ["Pink", 330], ["Red", 0], ["Orange", 28], ["Yellow", 50], ["Green", 125]];
const CHIP_KEYS = { electronic: "mElectronic", melodic: "mMelodic", dnb: "mDnb", dubstep: "mDubstep", trap: "mTrap", calm: "mCalm" };
const tt = (k) => (typeof t === "function" ? t(k) : (typeof LOCALES !== "undefined" ? LOCALES.en[k] : k));
const swName = (i) => { const a = typeof t === "function" ? t("swNames") : null; return (a && a[i]) || SWATCHES[i][0]; };
function relabelControls() {
    document.querySelectorAll("#genre-row [data-k], #color-btn[data-k]").forEach(n => { n.textContent = tt(n.dataset.k); });
    document.querySelectorAll("#genre-row [data-kph]").forEach(n => { n.placeholder = tt(n.dataset.kph); n.setAttribute("aria-label", tt(n.dataset.kph)); });
    document.querySelectorAll("#color-pop .swatch").forEach(n => { const nm = swName(Number(n.dataset.sw)); n.title = nm; n.setAttribute("aria-label", nm); });
    const pop = document.getElementById("color-pop"); if (pop) pop.setAttribute("aria-label", tt("colourBtn"));
    const cr = document.querySelector(".yt-dock-credit"); if (cr) cr.textContent = tt("ncsCredit");
}
if (typeof document !== "undefined") document.addEventListener("ms-lang", relabelControls);
function buildControls() {
    const panel = document.getElementById("floating-player");
    if (panel && !document.getElementById("genre-row")) {
        const row = document.createElement("div"); row.id = "genre-row"; row.className = "genre-row";
        const lab = document.createElement("div"); lab.className = "genre-label"; lab.textContent = tt("mPick"); lab.dataset.k = "mPick";
        row.appendChild(lab);
        MUSIC_GENRES.forEach(g => {
            const b = document.createElement("button"); b.type = "button"; b.className = "genre-chip";
            b.dataset.k = CHIP_KEYS[g.key]; b.textContent = tt(CHIP_KEYS[g.key]);
            b.onclick = () => startGenre(g);
            row.appendChild(b);
        });
        const form = document.createElement("form"); form.className = "song-form";
        const inp = document.createElement("input"); inp.type = "text"; inp.maxLength = 100; inp.className = "song-input"; inp.dataset.kph = "songPh"; inp.placeholder = tt("songPh"); inp.setAttribute("aria-label", tt("songPh"));
        const go = document.createElement("button"); go.type = "submit"; go.className = "genre-chip"; go.dataset.k = "songGo"; go.textContent = tt("songGo");
        form.append(inp, go);
        form.addEventListener("submit", (e) => { e.preventDefault(); const q = inp.value.trim(); if (q.length < 2) return; inp.value = ""; if (typeof SFX !== "undefined" && SFX.click) SFX.click(); const boxes = typeof activeBoxes === "function" ? activeBoxes() : []; rememberUser(q); playSong(q, boxes); });
        form.addEventListener("keydown", (e) => e.stopPropagation());       // typing a song must not trigger the Space-to-talk shortcut
        row.appendChild(form);
        const off = document.createElement("button"); off.type = "button"; off.className = "genre-chip off"; off.dataset.k = "mStop"; off.textContent = tt("mStop"); off.onclick = stopMusic; row.appendChild(off);
        panel.appendChild(row);
    }
    const bar = document.querySelector(".about-bar");
    if (bar && !document.getElementById("color-btn")) {
        const btn = document.createElement("button"); btn.id = "color-btn"; btn.type = "button"; btn.className = "about-link"; btn.dataset.k = "colourBtn"; btn.textContent = tt("colourBtn");
        btn.setAttribute("aria-haspopup", "true"); btn.setAttribute("aria-expanded", "false");
        // keep-hue: each swatch sets its OWN true colour via inline hsl() below, but the popover lives inside
        // #main-ui, which gets the current theme's hue-rotate() filter -- without this, picking any theme other
        // than the default would visibly discolour every swatch by that same amount (e.g. the "Red" swatch
        // would render orange-ish after a "Blue" theme was applied), making it impossible to tell what you're
        // about to pick. keep-hue applies the inverse rotation so the swatches always show their real colour.
        const pop = document.createElement("div"); pop.id = "color-pop"; pop.className = "color-pop keep-hue hidden"; pop.setAttribute("role", "group"); pop.setAttribute("aria-label", tt("colourBtn"));
        SWATCHES.forEach(([name, hue], i) => {
            const sw = document.createElement("button"); sw.type = "button"; sw.className = "swatch"; sw.dataset.sw = i; sw.title = swName(i); sw.setAttribute("aria-label", swName(i));
            sw.style.background = `hsl(${hue} 85% 55%)`;
            sw.onclick = () => { setThemeColor(name === "Cyan" ? null : { hue, word: name }, true); };
            pop.appendChild(sw);
        });
        btn.onclick = (e) => { e.stopPropagation(); const open = pop.classList.toggle("hidden") === false; btn.setAttribute("aria-expanded", String(open)); };
        document.addEventListener("pointerdown", (e) => { if (!pop.classList.contains("hidden") && !pop.contains(e.target) && e.target !== btn) { pop.classList.add("hidden"); btn.setAttribute("aria-expanded", "false"); } });
        bar.insertBefore(btn, bar.firstChild); bar.appendChild(pop);
    }
}
if (typeof document !== "undefined") { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", buildControls); else buildControls(); }

// A saved favourite colour is applied at load (no animation), so the site greets you in your colour.
(function restoreColor() {
    if (typeof document === "undefined") return;
    const c = loadColor();
    if (c) { companion.color = c; companion.stage = COLOR_STAGES.length; applyTheme(c, 1); }
})();

if (typeof module !== "undefined" && module.exports) {
    module.exports = { extractSongQuery, MUSIC_STOP, MUSIC_NEXT, MUSIC_NOUN, PLAY_VERB, PLAY_VERB_STRONG, PLAY_VERB_WEAK, COLOR_RESET, COLOR_NOUN, COMPANION_TEXT, MUSIC_GENRES, matchGenre, parseColor, hueRotationFor, extractName, companion, COLOR_STAGES };
}
