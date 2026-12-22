/* BIOMOTOR – languages of India for "Speak, Read & Write" (games/read.html): the 22 languages of the Eighth Schedule and English.
   Each: id, English name, own name, where it is spoken (for the search), writing system, alphabet groups, vowel signs, 24 picture words, "say after me".
   Also turns any Indian script into Devanagari, so that a Hindi or Marathi voice can read it when the device has no voice of its own, and into plain sounds for listening. */
(() => {
const PIC = 'mother:👩 father:👨 water:💧 milk:🥛 house:🏠 sun:☀️ moon:🌙 star:⭐ flower:🌸 tree:🌳 leaf:🍃 fish:🐟 cow:🐄 cat:🐈 dog:🐕 bird:🐦 elephant:🐘 mango:🥭 banana:🍌 rice:🍚 hand:✋ eye:👁️ ear:👂 nose:👃'.split(' ').map(x => x.split(':'));
const DC = 'क ख ग घ ङ च छ ज झ ञ ट ठ ड ढ ण त थ द ध न प फ ब भ म य र ल व श ष स ह', DS = 'ा ि ी ु ू ृ े ै ो ौ ं ः';
const AR = 'ا ب پ ت ٹ ث ج چ ح خ د ڈ ذ ر ڑ ز ژ س ش ص ض ط ظ ع غ ف ق ک گ ل م ن و ہ ھ ء ی ے', AN = 'अलिफ़ बे पे ते टे से जीम चे हे ख़े दाल डाल ज़ाल रे ड़े ज़े झ़े सीन शीन स्वाद ज़्वाद तोय ज़ोय ऐन ग़ैन फ़े क़ाफ़ काफ़ गाफ़ लाम मीम नून वाव हे हे हमज़ा ये ये';
const SA = 'ا ب ٻ ڀ ت ٿ ٽ ٺ ث پ ج ڄ جھ ڃ چ ڇ ح خ د ڌ ڏ ڊ ڍ ذ ر ڙ ز س ش ص ض ط ظ ع غ ف ڦ ق ڪ ک گ ڳ گھ ڱ ل م ن ڻ و ه ء ي', SN = 'अलिफ़ बे बे भे ते थे टे ठे से पे जीम जे झे ञे चे छे हे ख़े दाल धाल डाल डाल ढाल ज़ाल रे ड़े ज़े सीन शीन स्वाद ज़्वाद तोए ज़ोए ऐन ग़ैन फ़े फे क़ाफ़ काफ़ खे गाफ़ गे घे ङे लाम मीम नून णे वाव हे हमज़ा ये';
const names = (a, b) => { const x = a.split(' '), y = b.split(' '), o = {}; x.forEach((c, i) => { o[c] = y[i]; }); return o; };
const V = 'Vowels', K = 'Consonants', dv = 'अ आ इ ई उ ऊ ऋ ए ऐ ओ औ अं अः', mv = 'अ आ इ ई उ ऊ ऋ ए ॲ ऐ ओ ऑ औ अं अः';
/* id | English | own name | places | script | vowels | consonants | signs | words (- = left out) | say after me | listeners to try */
const L = [
['en','English','English','all india','Latn','A E I O U','B C D F G H J K L M N P Q R S T V W X Y Z','a e i o u','mother father water milk house sun moon star flower tree leaf fish cow cat dog bird elephant mango banana rice hand eye ear nose','Say after me','en-IN'],
['hi','Hindi','हिन्दी','delhi uttar pradesh bihar madhya pradesh rajasthan haryana uttarakhand himachal jharkhand chhattisgarh','Deva',dv,DC+' क्ष त्र ज्ञ',DS,'माँ पिता पानी दूध घर सूरज चाँद तारा फूल पेड़ पत्ता मछली गाय बिल्ली कुत्ता चिड़िया हाथी आम केला चावल हाथ आँख कान नाक','मेरे साथ बोलो','hi-IN'],
['mr','Marathi','मराठी','maharashtra goa mumbai','Deva',mv,DC+' ळ क्ष ज्ञ',DS,'आई बाबा पाणी दूध घर सूर्य चंद्र तारा फूल झाड पान मासा गाय मांजर कुत्रा पक्षी हत्ती आंबा केळे भात हात डोळा कान नाक','माझ्या मागून बोला','mr-IN hi-IN'],
['ml','Malayalam','മലയാളം','kerala lakshadweep','Mlym','അ ആ ഇ ഈ ഉ ഊ ഋ എ ഏ ഐ ഒ ഓ ഔ അം അഃ','ക ഖ ഗ ഘ ങ ച ഛ ജ ഝ ഞ ട ഠ ഡ ഢ ണ ത ഥ ദ ധ ന പ ഫ ബ ഭ മ യ ര ല വ ശ ഷ സ ഹ ള ഴ റ','ാ ി ീ ു ൂ ൃ െ േ ൈ ൊ ോ ൌ ം ഃ','അമ്മ അച്ഛൻ വെള്ളം പാൽ വീട് സൂര്യൻ ചന്ദ്രൻ നക്ഷത്രം പൂവ് മരം ഇല മീൻ പശു പൂച്ച നായ പക്ഷി ആന മാങ്ങ വാഴപ്പഴം ചോറ് കൈ കണ്ണ് ചെവി മൂക്ക്','എന്റെ കൂടെ പറയൂ','ml-IN hi-IN'],
['te','Telugu','తెలుగు','andhra pradesh telangana hyderabad','Telu','అ ఆ ఇ ఈ ఉ ఊ ఋ ఎ ఏ ఐ ఒ ఓ ఔ అం అః','క ఖ గ ఘ ఙ చ ఛ జ ఝ ఞ ట ఠ డ ఢ ణ త థ ద ధ న ప ఫ బ భ మ య ర ల వ శ ష స హ ళ క్ష ఱ','ా ి ీ ు ూ ృ ె ే ై ొ ో ౌ ం ః','అమ్మ నాన్న నీళ్ళు పాలు ఇల్లు సూర్యుడు చంద్రుడు నక్షత్రం పువ్వు చెట్టు ఆకు చేప ఆవు పిల్లి కుక్క పక్షి ఏనుగు మామిడి అరటి అన్నం చేయి కన్ను చెవి ముక్కు','నాతో పాటు చెప్పండి','te-IN hi-IN'],
['ta','Tamil','தமிழ்','tamil nadu puducherry chennai','Taml','அ ஆ இ ஈ உ ஊ எ ஏ ஐ ஒ ஓ ஔ ஃ','க ங ச ஞ ட ண த ந ப ம ய ர ல வ ழ ள ற ன ஜ ஷ ஸ ஹ','ா ி ீ ு ூ ெ ே ை ொ ோ ௌ ்','அம்மா அப்பா தண்ணீர் பால் வீடு சூரியன் நிலா விண்மீன் பூ மரம் இலை மீன் பசு பூனை நாய் பறவை யானை மாம்பழம் வாழைப்பழம் சோறு கை கண் காது மூக்கு','என்னோடு சொல்லுங்கள்','ta-IN hi-IN'],
['kn','Kannada','ಕನ್ನಡ','karnataka bengaluru bangalore','Knda','ಅ ಆ ಇ ಈ ಉ ಊ ಋ ಎ ಏ ಐ ಒ ಓ ಔ ಅಂ ಅಃ','ಕ ಖ ಗ ಘ ಙ ಚ ಛ ಜ ಝ ಞ ಟ ಠ ಡ ಢ ಣ ತ ಥ ದ ಧ ನ ಪ ಫ ಬ ಭ ಮ ಯ ರ ಲ ವ ಶ ಷ ಸ ಹ ಳ','ಾ ಿ ೀ ು ೂ ೃ ೆ ೇ ೈ ೊ ೋ ೌ ಂ ಃ','ಅಮ್ಮ ಅಪ್ಪ ನೀರು ಹಾಲು ಮನೆ ಸೂರ್ಯ ಚಂದ್ರ ನಕ್ಷತ್ರ ಹೂವು ಮರ ಎಲೆ ಮೀನು ಹಸು ಬೆಕ್ಕು ನಾಯಿ ಹಕ್ಕಿ ಆನೆ ಮಾವು ಬಾಳೆ ಅನ್ನ ಕೈ ಕಣ್ಣು ಕಿವಿ ಮೂಗು','ನನ್ನ ಜೊತೆ ಹೇಳಿ','kn-IN hi-IN'],
['gu','Gujarati','ગુજરાતી','gujarat daman diu surat','Gujr','અ આ ઇ ઈ ઉ ઊ ઋ એ ઐ ઓ ઔ અં અઃ','ક ખ ગ ઘ ચ છ જ ઝ ટ ઠ ડ ઢ ણ ત થ દ ધ ન પ ફ બ ભ મ ય ર લ વ શ ષ સ હ ળ ક્ષ જ્ઞ','ા િ ી ુ ૂ ૃ ે ૈ ો ૌ ં ઃ','મા પિતા પાણી દૂધ ઘર સૂરજ ચાંદો તારો ફૂલ ઝાડ પાન માછલી ગાય બિલાડી કૂતરો પક્ષી હાથી કેરી કેળું ભાત હાથ આંખ કાન નાક','મારી સાથે બોલો','gu-IN hi-IN'],
['bn','Bengali','বাংলা','west bengal tripura kolkata bangla','Beng','অ আ ই ঈ উ ঊ ঋ এ ঐ ও ঔ','ক খ গ ঘ ঙ চ ছ জ ঝ ঞ ট ঠ ড ঢ ণ ত থ দ ধ ন প ফ ব ভ ম য র ল শ ষ স হ ড় ঢ় য়','া ি ী ু ূ ৃ ে ৈ ো ৌ ং ঃ','মা বাবা জল দুধ ঘর সূর্য চাঁদ তারা ফুল গাছ পাতা মাছ গরু বিড়াল কুকুর পাখি হাতি আম কলা ভাত হাত চোখ কান নাক','আমার সাথে বলো','bn-IN hi-IN'],
['pa','Punjabi','ਪੰਜਾਬੀ','punjab chandigarh gurmukhi','Guru','ਅ ਆ ਇ ਈ ਉ ਊ ਏ ਐ ਓ ਔ','ਸ ਹ ਕ ਖ ਗ ਘ ਙ ਚ ਛ ਜ ਝ ਞ ਟ ਠ ਡ ਢ ਣ ਤ ਥ ਦ ਧ ਨ ਪ ਫ ਬ ਭ ਮ ਯ ਰ ਲ ਵ ੜ ਸ਼ ਖ਼ ਗ਼ ਜ਼ ਫ਼','ਾ ਿ ੀ ੁ ੂ ੇ ੈ ੋ ੌ ੰ','ਮਾਂ ਪਿਤਾ ਪਾਣੀ ਦੁੱਧ ਘਰ ਸੂਰਜ ਚੰਦ ਤਾਰਾ ਫੁੱਲ ਰੁੱਖ ਪੱਤਾ ਮੱਛੀ ਗਾਂ ਬਿੱਲੀ ਕੁੱਤਾ ਪੰਛੀ ਹਾਥੀ ਅੰਬ ਕੇਲਾ ਚੌਲ ਹੱਥ ਅੱਖ ਕੰਨ ਨੱਕ','ਮੇਰੇ ਨਾਲ ਬੋਲੋ','pa-Guru-IN hi-IN'],
['or','Odia','ଓଡ଼ିଆ','odisha orissa oriya bhubaneswar','Orya','ଅ ଆ ଇ ଈ ଉ ଊ ଋ ଏ ଐ ଓ ଔ','କ ଖ ଗ ଘ ଙ ଚ ଛ ଜ ଝ ଞ ଟ ଠ ଡ ଢ ଣ ତ ଥ ଦ ଧ ନ ପ ଫ ବ ଭ ମ ଯ ୟ ର ଲ ଳ ୱ ଶ ଷ ସ ହ କ୍ଷ','ା ି ୀ ୁ ୂ ୃ େ ୈ ୋ ୌ ଂ ଃ','ମା ବାପା ପାଣି କ୍ଷୀର ଘର ସୂର୍ଯ୍ୟ ଜହ୍ନ ତାରା ଫୁଲ ଗଛ ପତ୍ର ମାଛ ଗାଈ ବିଲେଇ କୁକୁର ଚଢ଼େଇ ହାତୀ ଆମ୍ବ କଦଳୀ ଭାତ ହାତ ଆଖି କାନ ନାକ','ମୋ ସହିତ କୁହ','or-IN hi-IN'],
['as','Assamese','অসমীয়া','assam guwahati axomiya','Beng','অ আ ই ঈ উ ঊ ঋ এ ঐ ও ঔ','ক খ গ ঘ ঙ চ ছ জ ঝ ঞ ট ঠ ড ঢ ণ ত থ দ ধ ন প ফ ব ভ ম য ৰ ল ৱ শ ষ স হ ক্ষ ড় ঢ় য়','া ি ী ু ূ ৃ ে ৈ ো ৌ ং ঃ','মা দেউতা পানী গাখীৰ ঘৰ সূৰ্য জোন তৰা ফুল গছ পাত মাছ গৰু মেকুৰী কুকুৰ চৰাই হাতী আম কল ভাত হাত চকু কাণ নাক','মোৰ লগত কোৱা','as-IN bn-IN hi-IN'],
['ur','Urdu','اردو','jammu kashmir telangana uttar pradesh lucknow hyderabad','Arab','آ اَ اِ اُ اے او',AR,'ا ی و ے','ماں باپ پانی دودھ گھر سورج چاند تارا پھول پیڑ پتا مچھلی گائے بلی کتا چڑیا ہاتھی آم کیلا چاول ہاتھ آنکھ کان ناک','میرے ساتھ بولو','ur-IN hi-IN'],
['kok','Konkani','कोंकणी','goa karnataka maharashtra','Deva',mv,DC+' ळ क्ष ज्ञ',DS,'आवय बापूय उदक दूद घर सूर्य चंद्र तारो फूल झाड पान नुस्तें गाय माजर सुणें सवणें हती आंबो केळें शीत हात दोळो कान नाक','म्हज्या वांगडा सांग','mr-IN hi-IN'],
['ne','Nepali','नेपाली','sikkim west bengal darjeeling','Deva',dv,DC+' क्ष त्र ज्ञ',DS,'आमा बुबा पानी दूध घर सूर्य चन्द्रमा तारा फूल रूख पात माछा गाई बिरालो कुकुर चरा हात्ती आँप केरा भात हात आँखा कान नाक','मसँग भन','ne-NP hi-IN'],
['sa','Sanskrit','संस्कृतम्','all india samskrit uttarakhand','Deva','अ आ इ ई उ ऊ ऋ ॠ ऌ ए ऐ ओ औ अं अः',DC+' क्ष त्र ज्ञ',DS,'माता पिता जलम् दुग्धम् गृहम् सूर्यः चन्द्रः तारा पुष्पम् वृक्षः पत्रम् मत्स्यः धेनुः मार्जारः शुनकः खगः गजः आम्रम् कदलीफलम् ओदनम् हस्तः नेत्रम् कर्णः नासिका','मया सह वदतु','hi-IN'],
['mai','Maithili','मैथिली','bihar jharkhand mithila','Deva',dv,DC+' क्ष त्र ज्ञ',DS,'माय बाबू पानि दूध घर सूरज चान तारा फूल गाछ पात माछ गाय बिलाड़ि कुकुर चिड़ै हाथी आम केरा भात हाथ आँखि कान नाक','हमरा संग बाजू','hi-IN'],
['doi','Dogri','डोगरी','jammu kashmir himachal','Deva',dv,DC+' ड़ क्ष त्र ज्ञ',DS,'मां बब्ब पानी दुद्ध घर सूरज चन्न तारा फुल्ल बूह्टा पत्तर मच्छी गां बिल्ली कुत्ता चिड़ी हाथी अंब केला चौल हत्थ अक्ख कन्न नक्क','मेरे कन्नै बोलो','hi-IN'],
['brx','Bodo','बर’','assam bodoland boro','Deva','अ आ इ उ ए ऐ ओ औ','ख ग ङ ज थ द न फ ब म य र ल व स ह','ा ि ु े ै ो ौ ं','आइ आफा दै गाइखेर न’ सान अखाफोर हाथरखि बिबार बिफां बिलाइ ना मोसौ मावजि सैमा दाउ मैदेर थाइजौ थालिर ओंखाम आखाइ मेगन खोमा गोनथों','','hi-IN'],
['mni','Manipuri (Meitei)','ꯃꯩꯇꯩꯂꯣꯟ','manipur imphal meiteilon','Mtei','ꯑ ꯑꯥ ꯏ ꯎ ꯑꯦ ꯑꯣ ꯑꯩ ꯑꯧ','ꯀ ꯁ ꯂ ꯃ ꯄ ꯅ ꯆ ꯇ ꯈ ꯉ ꯊ ꯋ ꯌ ꯍ ꯐ ꯒ ꯓ ꯔ ꯕ ꯖ ꯗ ꯘ ꯙ ꯚ','ꯥ ꯤ ꯨ ꯦ ꯣ ꯩ ꯧ ꯪ','ꯏꯃꯥ ꯏꯄꯥ ꯏꯁꯤꯡ ꯁꯪꯒꯣꯝ ꯌꯨꯝ ꯅꯨꯃꯤꯠ ꯊꯥ ꯊꯋꯥꯟꯃꯤꯆꯥꯛ ꯂꯩ ꯎ ꯃꯅꯥ ꯉꯥ ꯁꯟ ꯍꯧꯗꯣꯡ ꯍꯨꯏ ꯎꯆꯦꯛ ꯁꯥꯃꯨ ꯍꯩꯅꯧ ꯂꯐꯣꯢ ꯆꯥꯛ ꯈꯨꯠ ꯃꯤꯠ ꯅꯥꯀꯣꯡ ꯅꯥꯇꯣꯟ','ꯑꯩꯒꯥ ꯂꯣꯌꯅꯅ ꯍꯥꯌꯕꯤꯌꯨ','hi-IN'],
['sat','Santali','ᱥᱟᱱᱛᱟᱲᱤ','jharkhand west bengal odisha ol chiki','Olck','ᱚ ᱟ ᱤ ᱩ ᱮ ᱳ','ᱛ ᱜ ᱝ ᱞ ᱠ ᱡ ᱢ ᱣ ᱥ ᱦ ᱧ ᱨ ᱪ ᱫ ᱬ ᱭ ᱯ ᱰ ᱱ ᱲ ᱴ ᱵ ᱶ','ᱚ ᱟ ᱤ ᱩ ᱮ ᱳ','ᱟᱭᱚ ᱵᱟᱵᱟ ᱫᱟᱜ ᱛᱚᱣᱟ ᱚᱲᱟᱜ - ᱪᱟᱸᱫᱚ ᱤᱯᱤᱞ ᱵᱟᱦᱟ ᱫᱟᱨᱮ ᱥᱟᱠᱟᱢ ᱦᱟᱹᱠᱩ ᱜᱟᱹᱭ ᱯᱩᱥᱤ ᱥᱮᱛᱟ ᱪᱮᱬᱮ ᱦᱟᱹᱛᱤ ᱩᱞ ᱠᱟᱭᱨᱟ ᱫᱟᱠᱟ ᱛᱤ ᱢᱮᱫ ᱞᱩᱛᱩᱨ ᱢᱩ','ᱤᱧ ᱥᱟᱶ ᱨᱚᱲ ᱢᱮ','hi-IN'],
['sd','Sindhi','سنڌي','gujarat maharashtra rajasthan ulhasnagar','Arab','آ اَ اِ اُ اي او',SA,'ا ي و','ماءُ پيءُ پاڻي کير گھر سج چنڊ تارو گل وڻ پن مڇي ڳئون ٻلي ڪتو پکي هاٿي انب ڪيلو چانور هٿ اک ڪن نڪ','مون سان گڏ چئو','hi-IN'],
['ks','Kashmiri','کٲشُر','jammu kashmir srinagar koshur','Arab','آ اَ اِ اُ اے او',AR,'ا ی و ے','موج مول آب دۄد گَر آفتاب زوٗن تارُک پوش کُل - گاڑ گاو بروٗر ہوٗن جاناوار ہوس اَمب کیل بَتہٕ اَتھٕ اَچھ کَن نَس','','ur-IN hi-IN']];
/* how the words written in Arabic letters are read, in Devanagari */
const READ = { ur: 'माँ बाप पानी दूध घर सूरज चाँद तारा फूल पेड़ पत्ता मछली गाय बिल्ली कुत्ता चिड़िया हाथी आम केला चावल हाथ आँख कान नाक', sd: 'माउ पीउ पाणी खीर घर सिज चंड तारो गुल वण पन मछी गऊं बिली कुतो पखी हाथी अंब केलो चांवर हथ अख कन नक', ks: 'मॉज मोल आब दोद गर आफ़ताब ज़ून तारुक पोश कुल - गाड गाव ब्रोर हून जानावार होस अंब केल बत अथ अछ कन नस' }, ASK = { ur: 'मेरे साथ बोलो', sd: 'मूं सां गडु चओ' };
const ARN = { ur: names(AR, AN), ks: names(AR, AN), sd: names(SA, SN) }, ARV = names('آ اَ اِ اُ اے او اي', 'आ अ इ उ ए ओ ई');
/* Arabic letters → Devanagari consonants (for joining letters and for comparing what was heard) */
const AC = names('ب پ ت ٹ ث ج چ ح خ د ڈ ذ ر ڑ ز ژ س ش ص ض ط ظ ع غ ف ق ک گ ل م ن و ہ ھ ی ے ٻ ڀ ٿ ٽ ٺ ڄ ڃ ڇ ڌ ڏ ڊ ڍ ڙ ڦ ڪ ڳ ڱ ڻ ه ي ں', 'ब प त ट स ज च ह ख द ड ज़ र ड़ ज़ ज स श स ज़ त ज़ अ ग फ क क ग ल म न व ह ह य य ब भ थ ट ठ ज ञ छ ध ड ड ढ ड़ फ क ग ङ ण ह य ं');
const MT = names('ꯀ ꯁ ꯂ ꯃ ꯄ ꯅ ꯆ ꯇ ꯈ ꯉ ꯊ ꯋ ꯌ ꯍ ꯎ ꯏ ꯐ ꯑ ꯒ ꯓ ꯔ ꯕ ꯖ ꯗ ꯘ ꯙ ꯚ ꯛ ꯜ ꯝ ꯞ ꯟ ꯠ ꯡ ꯢ ꯥ ꯤ ꯨ ꯦ ꯣ ꯩ ꯧ ꯪ', 'क स ल म प न च त ख ङ थ व य ह उ इ फ अ ग झ र ब ज द घ ध भ क् ल् म् प् न् त् ं इ ा ि ु े ो ै ौ ं');
const OV = names('ᱚ ᱟ ᱤ ᱩ ᱮ ᱳ', 'ओ आ इ उ ए ओ'), OS = names('ᱚ ᱟ ᱤ ᱩ ᱮ ᱳ', 'ो ा ि ु े ो'), OC = names('ᱛ ᱜ ᱝ ᱞ ᱠ ᱡ ᱢ ᱣ ᱥ ᱦ ᱧ ᱨ ᱪ ᱫ ᱬ ᱭ ᱯ ᱰ ᱱ ᱲ ᱴ ᱵ ᱶ ᱷ', 'त ग ं ल क ज म व स ह ञ र च द ण य प ड न ड़ ट ब व ह');
const BLK = { Beng: 0x980, Guru: 0xA00, Gujr: 0xA80, Orya: 0xB00, Taml: 0xB80, Telu: 0xC00, Knda: 0xC80, Mlym: 0xD00 }, ODD = { 'ৎ': 'त्', 'ৰ': 'र', 'ৱ': 'व', 'ੰ': 'ं', 'ੱ': '', 'ୟ': 'य', 'ୱ': 'व', 'ൻ': 'न्', 'ർ': 'र्', 'ൽ': 'ल्', 'ൾ': 'ळ्', 'ൺ': 'ण्', 'ஃ': 'अक्' };
const FIX = { 'ऎ': 'ए', 'ऒ': 'ओ', 'ॆ': 'े', 'ॊ': 'ो', 'ऴ': 'ळ', 'ऱ': 'र', 'ऩ': 'न', 'ॗ': 'ौ' };
/* any Indian script → Devanagari */
function deva(t) { t = String(t).normalize('NFC');
 t = t.replace(/ੱ(.)/g, (m, c) => c + '੍' + c);
 let o = '', pv = false;   // pv: the last Ol Chiki letter was a consonant
 for (const c of t) { const n = c.codePointAt(0); let r = c;
  if (c in ODD) r = ODD[c]; else if (c in MT) r = MT[c];
  else if (n >= 0x1C50 && n <= 0x1C7F) { if (c in OC) { r = pv && OC[c] !== 'ं' ? '्' + OC[c] : OC[c]; pv = OC[c] !== 'ं'; } else if (c in OV) { r = pv ? OS[c] : OV[c]; pv = false; } else r = c === 'ᱸ' ? 'ं' : ''; o += r; continue; }
  else if (n >= 0x980 && n < 0xD80) r = String.fromCodePoint(n - (n - 0x900) % 0x80 - ((n - 0x900) / 0x80 | 0) * 0x80 + (n - 0x900) % 0x80);
  else if (n >= 0x600 && n < 0x700) r = c === 'آ' ? 'आ' : c === 'ا' ? 'ा' : (AC[c] || '');
  o += FIX[r] || r; }
 return o.normalize('NFC').replace(/[\u200c\u200d]/g, ''); }
/* Devanagari or Latin → plain sounds. Vowel length and breath are dropped: a listener cannot tell them apart in a child's single sound */
const DV = names('क ख ग घ ङ च छ ज झ ञ ट ठ ड ढ ण त थ द ध न प फ ब भ म य र ल ळ व श ष स ह अ आ इ ई उ ऊ ऋ ॠ ऌ ए ऐ ओ औ ऑ ॲ ा ि ी ु ू ृ े ै ो ौ ॉ ॅ ं ँ ः', 'k k g g n c c j j n t t d d n t t d d n p p b b m y r l l v s s s h a a i i u u ri ri l e e o o o e a i i u u ri e e o o o e n n h');
const sound = w => { w = deva(w); return /[ऀ-ॿ]/.test(w) ? [...w.normalize('NFD').replace(/[ड]़|[ढ]़/g, 'र')].map(c => DV[c] || '').join('').replace(/(.)\1+/g, '$1')
 : w.toLowerCase().replace(/[^a-z]/g, '').replace(/ght/g, 't').replace(/th/g, 't').replace(/ph/g, 'p').replace(/f/g, 'p').replace(/sh/g, 's').replace(/ch/g, 'c').replace(/ck|q/g, 'k').replace(/w/g, 'v').replace(/z/g, 'j').replace(/x/g, 'ks').replace(/ee|ea/g, 'i').replace(/oo/g, 'u').replace(/(.)\1+/g, '$1'); };
/* one written syllable at a time: base letter, its signs, and letters joined by a virama (not in Tamil, where the dotted letter stands alone) */
const VIR = '\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0C4D\u0CCD\u0D4D';
const RT = /\p{L}\p{M}*['’]?/gu;
const LONSUM = /[ꯛꯜꯝꯞꯟꯠꯡꯢ]/;
function parts(t, sc) { let a = (String(t).normalize('NFC').replace(/[\u200b-\u200d]/g, '').match(RT) || []).filter(x => x.trim());
 if (sc !== 'Taml') a = a.reduce((o, x) => { const p = o[o.length - 1]; if (p && VIR.includes(p[p.length - 1])) o[o.length - 1] += x; else o.push(x); return o; }, []);
 if (sc === 'Arab') a = a.reduce((o, x) => { if (/^ھ/.test(x) && o.length) o[o.length - 1] += x; else o.push(x); return o; }, []);
 if (sc === 'Mtei') a = a.reduce((o, x) => { if (LONSUM.test(x[0]) && o.length) o[o.length - 1] += x; else o.push(x); return o; }, []);
 if (sc === 'Olck') a = a.reduce((o, x) => { const p = o[o.length - 1]; if (OV[x[0]] && p && !OV[p[0]] || /^[ᱸᱹᱺᱻᱼᱽ]/.test(x) && p) o[o.length - 1] += x; else o.push(x); return o; }, []);
 return a; }
const FONT = { Latn: 'Baloo 2', Deva: 'Noto Sans Devanagari', Beng: 'Noto Sans Bengali', Gujr: 'Noto Sans Gujarati', Guru: 'Noto Sans Gurmukhi', Orya: 'Noto Sans Oriya', Taml: 'Noto Sans Tamil', Telu: 'Noto Sans Telugu', Knda: 'Noto Sans Kannada', Mlym: 'Noto Sans Malayalam', Mtei: 'Noto Sans Meetei Mayek', Olck: 'Noto Sans Ol Chiki', Arab: 'Noto Naskh Arabic' };
const ALL = L.map(([id, en, own, at, sc, v, k, sg, w, ask, sr]) => { const rd = (READ[id] || '').split(' ');
 return { id, en, own, at, sc, rtl: sc === 'Arab', font: FONT[sc], v: v.split(' '), k: k.split(' '), signs: sg.split(' '), ask, askR: ASK[id] || '', sr: sr.split(' '),
  words: w.split(' ').map((t, i) => ({ t, en: PIC[i][0], pic: PIC[i][1], read: rd[i] || '' })).filter(x => x.t !== '-') }; });
window.BMLang = { all: ALL, by: id => ALL.find(l => l.id === id) || ALL[0], deva, sound, parts, arabic: (id, c) => (ARN[id] || {})[c] || ARV[c] || ({ 'ں': 'नून ग़ुन्ना', 'ئ': 'हमज़ा', 'ۄ': 'वाव', 'وٗ': 'वाव', 'ہٕ': 'हे' })[c] || (ARN[id] || {})[c.normalize('NFD').replace(/\p{M}/gu, '')] || '', arCons: c => { const k = c.normalize('NFC').replace(/\p{M}/gu, ''), d = AC[k] || AC[k[0]] || '', n = 'क ग च ज ट ड त द प ब'.split(' ').indexOf(d); return k[1] === 'ھ' && n >= 0 ? 'ख घ छ झ ठ ढ थ ध फ भ'.split(' ')[n] : d; } };
})();
