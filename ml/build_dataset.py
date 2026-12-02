"""Builds dataset_v2.csv — a larger hand-written multilingual set (9 intents x 3 languages)."""
import csv

D = {
"greeting": {
 "en": ["hello","hi","hey there","good morning","good evening","salam","hello, is anyone there","hi, i need help","greetings","hey, quick question"],
 "ur": ["السلام علیکم","ہیلو","صبح بخیر","شام بخیر","کیا کوئی موجود ہے","مجھے مدد چاہیے","سلام، کیا حال ہے","ہیلو، ایک سوال ہے","آپ کا دن اچھا ہو","خوش آمدید"],
 "ru": ["assalam o alaikum","hello","hi bhai","subah bakhair","sham bakhair","koi hai wahan","salam kaise hain","hello mujhe madad chahiye","hey ek sawal hai","aoa"]},
"goodbye": {
 "en": ["bye","goodbye","see you","talk later","thanks, bye","have to go now","catch you later","that is all, bye","good night","see you tomorrow"],
 "ur": ["خدا حافظ","الوداع","پھر ملیں گے","بعد میں بات کرتے ہیں","شکریہ، خدا حافظ","مجھے جانا ہے","شب بخیر","بس اتنا ہی، خدا حافظ","کل بات ہو گی","اپنا خیال رکھیں"],
 "ru": ["khuda hafiz","allah hafiz","phir milenge","baad mein baat karte hain","shukriya, khuda hafiz","mujhe jana hai","shab bakhair","bas itna hi, khuda hafiz","kal baat hogi","apna khayal rakhein"]},
"order_status": {
 "en": ["where is my order","track my order","has my parcel shipped","when will my order arrive","order status please","my delivery is late","is my order dispatched","i need tracking number","order not received yet","what happened to my order"],
 "ur": ["میرا آرڈر کہاں ہے","آرڈر ٹریک کریں","پارسل بھیج دیا کیا","ڈیلیوری کب ہو گی","آرڈر کی حالت بتائیں","میری ڈیلیوری لیٹ ہے","آرڈر روانہ ہوا ہے کیا","ٹریکنگ نمبر چاہیے","آرڈر ابھی نہیں ملا","میرے آرڈر کا کیا ہوا"],
 "ru": ["mera order kahan hai","order track karna hai","parcel bhej diya kya","delivery kab hogi","order ka status batao","meri delivery late hai","order dispatch hua hai kya","tracking number chahiye","order abhi tak nahi mila","mere order ka kya hua"]},
"product_price": {
 "en": ["how much is this","what is the price","price please","cost of this item","how much does it cost","rate batao","what is the rate","give me the price","is there any discount","how much for two pieces"],
 "ur": ["اس کی قیمت کیا ہے","قیمت بتائیں","اس کا ریٹ کیا ہے","کتنی قیمت ہے","کتنے کا ہے یہ","رعایت ہے کیا","دو عدد کی قیمت کیا ہو گی","ریٹ بتا دیں","قیمت کتنی ہے بھائی","کیا ڈسکاؤنٹ ہے"],
 "ru": ["is ki qeemat kya hai","price batao","rate kya hai","kitne ka hai","kitna price hai bhai","discount hai kya","do piece ki qeemat","rate bhej dein","qeemat kitni hai","koi offer hai"]},
"product_availability": {
 "en": ["is it in stock","do you have this","is this available","any stock left","is black colour available","do you have size large","can i order this now","is it sold out","availability please","is the item available in white"],
 "ur": ["یہ اسٹاک میں ہے","کیا یہ موجود ہے","دستیاب ہے کیا","اسٹاک باقی ہے","بلیک رنگ موجود ہے","لارج سائز ہے","ابھی آرڈر کر سکتا ہوں","ختم ہو گیا ہے کیا","دستیابی بتائیں","سفید رنگ میں ہے"],
 "ru": ["ye stock mein hai","ye available hai","mojood hai kya","stock bacha hai","black colour hai","large size hai","abhi order kar sakta hoon","sold out hai kya","availability batao","white mein hai"]},
"business_hours": {
 "en": ["what are your timings","when do you open","are you open today","closing time","open on sunday","what time do you close","are you open right now","shop timings please","working hours","open on public holidays"],
 "ur": ["آپ کے اوقات کار کیا ہیں","کب کھلتے ہیں","آج کھلا ہے","بند کب ہوتے ہیں","اتوار کو کھلا ہوتا ہے","کتنے بجے بند کرتے ہیں","ابھی کھلا ہے کیا","دکان کے اوقات بتائیں","کام کے اوقات","چھٹی والے دن کھلا ہوتا ہے"],
 "ru": ["aap ke timings kya hain","kab khulte hain","aaj open hai","band kab hote hain","sunday ko open hota hai","kitne baje band karte hain","abhi khula hai kya","shop timings batao","kaam ke auqaat","chutti wale din open hota hai"]},
"complaint": {
 "en": ["my order is damaged","i received the wrong item","i want to complain","product is not working","this is a bad experience","my parcel was broken","i got a defective piece","wrong size delivered","refund please, item is faulty","i am not happy with the quality"],
 "ur": ["میرا آرڈر خراب آیا ہے","غلط چیز بھیج دی","شکایت کرنی ہے","پروڈکٹ کام نہیں کر رہی","بہت برا تجربہ رہا","پارسل ٹوٹا ہوا آیا","خراب چیز ملی ہے","غلط سائز بھیج دیا","ریفنڈ چاہیے، چیز خراب ہے","کوالٹی اچھی نہیں ہے"],
 "ru": ["mera order kharab aya hai","ghalat item bheja hai","shikayat karni hai","product kaam nahi kar raha","bohat bura experience raha","parcel toota hua aya","kharab cheez mili hai","ghalat size bheja hai","refund chahiye, cheez kharab hai","quality achi nahi hai"]},
"human_support": {
 "en": ["i want to talk to a human","connect me to support","agent please","real person needed","i need a manager","transfer me to staff","can a human reply","talk to someone please","i want to speak to your team","give me a live agent"],
 "ur": ["مجھے کسی انسان سے بات کرنی ہے","سپورٹ سے رابطہ کریں","ایجنٹ سے بات کروائیں","کوئی شخص چاہیے","منیجر سے بات کرنی ہے","کسی بندے سے بات کروائیں","کیا کوئی انسان جواب دے گا","ٹیم سے بات کرنی ہے","لائیو ایجنٹ دیں","مجھے عملے سے رابطہ چاہیے"],
 "ru": ["insan se baat karni hai","support se connect karo","agent chahiye","koi banda bhejo","manager se baat karni hai","kisi bande se baat karo","koi insan reply karega","team se baat karni hai","live agent dein","mujhe staff se rabta chahiye"]},
"thanks": {
 "en": ["thank you","thanks a lot","appreciate it","great, thanks","thank you so much","that helps, thanks","many thanks","thanks for the help","perfect, thank you","much appreciated"],
 "ur": ["شکریہ","بہت شکریہ","آپ کا احسان ہے","بہت اچھا، شکریہ","بہت بہت شکریہ","مدد کے لیے شکریہ","جزاک اللہ","شکریہ بھائی","بہت اچھا لگا، شکریہ","آپ کی مدد کا شکریہ"],
 "ru": ["shukriya","bohat shukriya","meherbani","zabardast, shukriya","bohat bohat shukriya","madad ke liye shukriya","jazak allah","shukriya bhai","bohat acha laga, shukriya","aap ki madad ka shukriya"]},
}

LANG = {"en": "English", "ur": "Urdu", "ru": "Roman Urdu"}
rows = []
for intent, langs in D.items():
    for key, texts in langs.items():
        for t in texts:
            rows.append({"text": t, "intent": intent, "language": LANG[key]})

with open("dataset_v2.csv", "w", newline="", encoding="utf-8") as f:
    w = csv.DictWriter(f, fieldnames=["text", "intent", "language"])
    w.writeheader(); w.writerows(rows)
print("rows:", len(rows), "| per intent:", len(rows) // 9)
