# Builds the sentences that teach the intent model which ones mean the same as a phrase the user
# saved for a command of their own.
#   python -I pairs.py <download folder> <out folder>
# Writes pairs.json, [{"same": [text], "not": [text], "s": source}]: any two of "same" mean the
# same, and nothing in "not" means that, however many words it shares. The exam, the practice set
# and the CLINC intents of score.ts are left out.
import json, os, random, re, sys, unicodedata
from collections import Counter

import pyarrow.parquet as pq

DATA, OUT = sys.argv[1:]
HERE = os.path.dirname(os.path.abspath(__file__))
random.seed(7)


def read(path):
    with open(path, encoding="utf8") as f:
        return json.load(f)


# As modelText in src/core/intent.ts.
def norm(t):
    t = re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", t.replace("%", " percent"))).lower()
    return " ".join(re.sub(r"[^a-z0-9' ]+", " ", t).replace("'", "").split())


HELD = {
    norm(t)
    for f in ("alike-exam", "alike-practice")
    for i in read(f"{HERE}/sentences/{f}.json")
    for t in (i["saved"], *i["same"], *i["not"])
}
sets = []


def add(same, other, source):
    same = [t for t in dict.fromkeys(map(norm, same)) if t and t not in HELD]
    other = [t for t in dict.fromkeys(map(norm, other)) if t and t not in HELD and t not in same]
    if len(same) > 1:
        sets.append({"same": same, "not": other, "s": source})


for i in read(f"{HERE}/sentences/alike.json"):
    add([i["saved"], *i["same"]], i["not"], "written")


# ---- made from parts: the same thing, asked in many ways, next to what is said about it ----

def words(text):
    return [w.strip() for w in text.split(",")]


LATER = words("tomorrow,in ten minutes,at six,tonight,next week,after dinner,on friday,later,when i get home")
AND = words("and tell me the weather,and open firefox,and then call me,for my sister")


def fill(templates, **parts):
    return [t.format(**parts) for t in templates]


def pick(items, count):
    return random.sample(items, min(count, len(items)))


def opposed(groups, extra, others):
    """One set for each way to use the thing, with the other ways among its near misses."""
    for name, same in groups.items():
        rest = [t for n, g in groups.items() if n != name for t in pick(g, 4)]
        late = [f"{t} {random.choice(LATER)}" for t in pick(same[:4], 2)]
        late += [f"{t} {random.choice(AND)}" for t in pick(same[:4], 1)]
        dont = [f"dont {same[0]}", f"why did you {same[0]}", f"how do i {same[0]}", f"not {same[0]}"]
        elsewhere = [t for o in others for t in pick(o[name], 2)]
        yield same, rest + late + pick(dont, 2) + pick(extra, 12) + elsewhere



def household(objects, make):
    """`make(it)` gives the ways to use a thing and what is said about it."""
    for it in objects:
        groups, extra = make(it)
        others = [make(o)[0] for o in pick([o for o in objects if o != it], 2)]
        for same, other in opposed(groups, extra, others):
            add(same, other, "parts")


ACTIVITIES = words(
    "karate,tennis,cardio,leg day,arm day,spin class,ballet,judo,crossfit,weight lifting,rowing,cycling,climbing,"
    "guitar practice,drum practice,choir practice,singing lesson,spanish lesson,german class,maths class,homework,"
    "assignment,thesis,essay,reading hour,sketching,drawing class,pottery,woodwork,sewing,crochet,scrapbook,"
    "photo shoot,video edit,vlog,radio show,concert,rehearsal,magic show,puppet show,raid,boss fight,speed run,"
    "poker game,puzzle hour,treasure hunt,scavenger hunt,bingo,trivia,planning session,retro,sprint,code review,"
    "design review,standup,job interview,brainstorm,sales pitch,physio,back exercises,balance training,warm up,"
    "cool down,sit ups,squats,plank challenge,jump rope,hiit session,morning walk,hike,bike ride,road trip,"
    "night drive,school run,deep clean,spring cleaning,declutter,inventory,budget review,tax return,bookkeeping,"
    "grocery run,meal prep,cocktail class,wine tasting,tea ceremony,fasting,gratitude practice,affirmations,"
    "vocal exercises,speech therapy,typing practice,flash cards,exam prep,science project,simulation,backup,"
    "night watch,patrol,fire drill,ceremony,auction,debate,lecture,seminar"
)


def activity(it):
    my = random.choice(("my", "my", "the"))
    start = fill(
        words(
            "start {my} {it},begin {my} {it},lets do {my} {it},lets do some {it},time for {it},time for {my} {it},"
            "get {my} {it} going,kick off {my} {it},im ready for {my} {it},im going to do {my} {it} now,{it} time,"
            "okay {it} lets go,can you start {my} {it},i want to do {my} {it},lets get started with {my} {it},"
            "lets start {it},get me started on {my} {it},i want to start {my} {it} now,its time to do {my} {it},"
            "im starting {my} {it},lets get into {my} {it},ready for {it} get it started,off to do {my} {it}"
        ),
        it=it, my=my,
    )
    stop = fill(
        words(
            "stop {my} {it},end {my} {it},finish {my} {it},im done with {my} {it},thats it for {my} {it},"
            "quit {my} {it},lets stop {my} {it},thats enough {it},wrap up {my} {it},no more {it} for now,"
            "i want to stop {my} {it},okay stop {it}"
        ),
        it=it, my=my,
    )
    said = fill(
        words(
            "{my} {it} was hard,{my} {it} went really well,how was {my} {it},how was your {it},did you do your {it},"
            "i did {my} {it} yesterday,ive already done {my} {it},when does {my} {it} start,how long is {my} {it},"
            "{my} {it} got cancelled,skip {my} {it},pause {my} {it},cancel {my} {it},i hate {it},do you like {it},"
            "she does {it} every week,no {it} today,im not doing {it} today,i missed {my} {it},"
            "what do you need for {it},we had {it} last night,they talked about {it},is there {it} on monday,"
            "{it} is too expensive,my brother is into {it},i forgot about {my} {it},how do you spell {it},"
            "move {my} {it} to friday,remind me about {my} {it}"
        ),
        it=it, my=my,
    )
    return {"start": start, "stop": stop}, said


household(ACTIVITIES, activity)

DEVICES = words(
    "fan,heater,heating,kettle,coffee machine,oven,tv,telly,radio,desk lamp,bedroom light,kitchen lights,garden lights,"
    "hallway light,star lights,disco ball,aquarium light,air conditioning,humidifier,air purifier,robot mower,"
    "sprinkler,pool pump,hot tub,electric blanket,night light,porch light,neon sign,fog machine,camera,webcam,"
    "monitor,printer,server,3d printer,soundbar,record player,game console,vpn,wifi,bluetooth,alarm system,"
    "fairy lights,lava lamp,toaster,ring light,studio lights,projector screen,smart plug,extractor fan"
)


def device(it):
    on = words(
        "turn on the {it},turn the {it} on,switch on the {it},switch the {it} on,{it} on please,i want the {it} on,"
        "put the {it} on,get the {it} going,could you turn the {it} on,the {it} should be on,fire up the {it},"
        "lets have the {it} on,i need the {it} on,power up the {it}"
    )
    off = words(
        "turn off the {it},turn the {it} off,switch off the {it},switch the {it} off,{it} off please,"
        "i want the {it} off,shut off the {it},could you turn the {it} off,the {it} can go off,kill the {it},"
        "i dont need the {it} anymore,power down the {it}"
    )
    said = words(
        "the {it} is broken,is the {it} on,is the {it} still on,where is the {it},who left the {it} on,"
        "we bought a new {it},i turned the {it} on already,i turned the {it} off already,how much was the {it},"
        "the {it} is really loud,clean the {it},move the {it} to the left,the {it} keeps flickering,"
        "my dad fixed the {it},dont touch the {it},the {it} was on all night,do you like the {it},"
        "why is the {it} on,the {it} is on"
    )
    return {"on": fill(on, it=it), "off": fill(off, it=it)}, fill(said, it=it)


household(DEVICES, device)

# The task as an order, as something done, and done to what.
TASKS = [
    t.split("/")
    for t in words(
        "wash/washed/the car,wash/washed/the windows,fold/folded/the clothes,iron/ironed/the shirts,"
        "clean/cleaned/the kitchen,clean/cleaned/the fridge,feed/fed/the cat,feed/fed/the chickens,feed/fed/the rabbit,"
        "paint/painted/the fence,sweep/swept/the floor,mop/mopped/the floor,empty/emptied/the bins,"
        "take out/took out/the rubbish,sort/sorted/the recycling,walk/walked/the dogs,groom/groomed/the horse,"
        "change/changed/the sheets,rake/raked/the leaves,shovel/shovelled/the snow,polish/polished/the shoes,"
        "charge/charged/the scooter,refill/refilled/the soap,dust/dusted/the shelves,organise/organised/the closet,"
        "tidy/tidied/my room,write/wrote/the newsletter,write/wrote/my diary,check/checked/the mailbox,"
        "check/checked/the servers,review/reviewed/the budget,answer/answered/my emails,back up/backed up/my files,"
        "update/updated/the website,publish/published/the video,edit/edited/the photos,upload/uploaded/the pictures,"
        "deploy/deployed/the app,test/tested/the app,roast/roasted/the coffee,bake/baked/the bread,"
        "cook/cooked/the rice,prepare/prepared/the lunch boxes,pack/packed/the suitcase,load/loaded/the van,"
        "set/set/the table,decorate/decorated/the tree,wrap/wrapped/the presents,sharpen/sharpened/the knives,"
        "fix/fixed/the bike,repair/repaired/the roof,build/built/the bookcase,count/counted/the money,"
        "study/studied/my notes,learn/learned/my lines,call/called/my parents,visit/visited/my grandmother,"
        "greet/greeted/the guests,brief/briefed/the crew,brush/brushed/my teeth,do/did/my hair,do/did/my makeup"
    )
]


def task(it):
    verb, done, what = it
    do = words(
        "{verb} {what},time to {verb} {what},lets {verb} {what},im going to {verb} {what} now,help me {verb} {what},"
        "its time to {verb} {what},i want to {verb} {what},i need to {verb} {what} now,get started on {what} {verb} it,"
        "okay lets go {verb} {what},im about to {verb} {what},can we {verb} {what} now,we should {verb} {what} now"
    )
    said = words(
        "i {done} {what},i already {done} {what},did you {verb} {what},who {done} {what},{what} was a mess,"
        "dont {verb} {what},i forgot to {verb} {what},he never wants to {verb} {what},how often do you {verb} {what},"
        "where is {what},i lost {what},we {done} {what} last week,im done with {what},i dont want to {verb} {what},"
        "it takes hours to {verb} {what},have you seen {what},when did you {verb} {what},she {done} {what} yesterday"
    )
    return {"do": fill(do, verb=verb, what=what)}, fill(said, verb=verb, what=what, done=done)


household(TASKS, task)

ROOMS = words(
    "curtains,blinds,gate,garage door,front door,windows,kitchen,shop,lab,office,library,gym,classroom,greenhouse,"
    "pool,chicken coop,vault,bridge,portal,gallery,cinema,arcade,playroom,basement,shutters,skylight,cat flap"
)


def room(it):
    opened = words("open the {it},open up the {it},lets open the {it},can you open the {it},get the {it} open,i want the {it} open,the {it} can open,time to open the {it}")
    closed = words("close the {it},shut the {it},lets close the {it},can you close the {it},close up the {it},i want the {it} closed,the {it} can close,time to close the {it}")
    said = words(
        "the {it} is open,the {it} is closed,is the {it} open,who opened the {it},when does the {it} open,"
        "when does the {it} close,the {it} is dirty,i closed the {it},i opened the {it},clean the {it},"
        "they painted the {it},the {it} is stuck,i like your {it},meet me at the {it},the {it} was open all day"
    )
    return {"open": fill(opened, it=it), "closed": fill(closed, it=it)}, fill(said, it=it)


household(ROOMS, room)

FEELINGS = words(
    "happy,thirsty,stressed,angry,scared,excited,worried,annoyed,overwhelmed,confused,embarrassed,jealous,proud,"
    "restless,dizzy,homesick,heartbroken,grumpy,anxious,nauseous,hungover,relaxed,ready,late,lost,busy,sleepy,"
    "in love,in pain,in a hurry,in a bad mood,in a good mood"
)


def feeling(it):
    same = words(
        "im {it},im so {it},im really {it},im feeling {it},i feel {it},im {it} right now,im a bit {it},"
        "help im {it},im getting {it},today im {it},i am {it}"
    )
    said = words(
        "im not {it},are you {it},he is {it},she looks {it},i was {it},i was {it} yesterday,why are you {it},"
        "they were all {it},dont be {it},my dad is {it},youre {it},is she still {it},he said he was {it},"
        "im never {it},i used to be {it},who is {it},that makes him {it}"
    )
    return {"am": fill(same, it=it)}, fill(said, it=it)


household(FEELINGS, feeling)

PLACES = words(
    "gym,office,airport,station,library,park,church,hospital,dentist,doctor,hairdresser,market,bakery,garage,pool,"
    "cinema,theatre,stadium,museum,zoo,farm,lab,studio flat,cabin,mountains,forest,lake,city,club,pub,restaurant,"
    "supermarket,bank,garden centre,playground,skate park,football club"
)


def place(it):
    go = words(
        "im going to the {it},off to the {it},im off to the {it},heading to the {it},im heading to the {it} now,"
        "im leaving for the {it},time to go to the {it},lets go to the {it},on my way to the {it},"
        "okay were going to the {it},going to the {it} see you later"
    )
    back = words(
        "im back from the {it},just got back from the {it},im home from the {it},back from the {it},"
        "ive returned from the {it},im done at the {it}"
    )
    said = words(
        "the {it} is closed,how was the {it},i went to the {it} yesterday,im not going to the {it},"
        "which {it} do you go to,is the {it} open today,are you going to the {it},she works at the {it},"
        "the {it} was crowded,we met at the {it},how far is the {it},he is at the {it},there is a {it} near us,"
        "they are building a new {it},when are you going to the {it}"
    )
    return {"go": fill(go, it=it), "back": fill(back, it=it)}, fill(said, it=it)


household(PLACES, place)

PEOPLE = words(
    "my parents,the kids,my girlfriend,my boyfriend,my sister,my boss,the neighbours,the babysitter,the cleaner,"
    "the electrician,the postman,the band,the students,the clients,my friends,grandma,the boys,the girls,the teacher,"
    "the doctor,the cat,the dog"
)


def person(it):
    are = "are" if it.endswith("s") and not it.endswith("boss") else "is"
    if it == "the kids":
        are = "are"
    here = words(
        "{it} {are} here,{it} just arrived,{it} {are} at the door,{it} just got here,{it} just walked in,"
        "here {are} {it},{it} came in,look {it} {are} here"
    )
    gone = words(
        "{it} left,{it} {are} gone,{it} just left,{it} went away,{it} {are} not here anymore,{it} drove off"
    )
    said = words(
        "when {are} {it} coming,{are} {it} here yet,call {it},{it} live near the station,{it} called yesterday,"
        "{it} {are} late,{it} {are} really nice,where {are} {it},i saw {it} last week,{it} will be here at five,"
        "what did {it} say,i have to ask {it},{it} {are} not coming"
    )
    return {"here": fill(here, it=it, are=are), "gone": fill(gone, it=it, are=are)}, fill(said, it=it, are=are)


household(PEOPLE, person)

MODES = words(
    "movie,night,morning,party,sleep,focus,work,guest,away,holiday,summer,winter,halloween,birthday,cooking,dinner,"
    "gaming,reading,streaming,cinema,baby,quiet,silent,privacy,energy saving,storm,ninja,zombie,beast,hero,"
    "monk,chill,romance,study,cleaning,emergency,panic,demo,recording,tablet,theatre,pirate,robot,space,jungle"
)


def mode(it):
    on = words(
        "{it} mode,turn on {it} mode,switch to {it} mode,{it} mode on,activate {it} mode,put it in {it} mode,"
        "go into {it} mode,lets go {it} mode,enable {it} mode,start {it} mode,i want {it} mode,time for {it} mode"
    )
    off = words(
        "turn off {it} mode,{it} mode off,stop {it} mode,exit {it} mode,get out of {it} mode,disable {it} mode,"
        "no more {it} mode,end {it} mode"
    )
    said = words(
        "what does {it} mode do,is {it} mode on,{it} mode is broken,who made {it} mode,how does {it} mode work,"
        "the {it} was nice,{it} mode drains the battery,he was in {it} mode all day,i like {it} mode,"
        "did you turn on {it} mode,my phone has a {it} mode"
    )
    return {"on": fill(on, it=it), "off": fill(off, it=it)}, fill(said, it=it)


household(MODES, mode)

OCCASIONS = words(
    "pizza,taco,sushi,cocktail,wine,curry,burger,soup,pasta,ice cream,cheese,poker,bingo,karaoke,film,sci fi,horror,"
    "anime,football,rugby,cricket,wrestling,racing,disco,jazz,lego,puzzle,craft,science,spa,pyjama,girls,boys,family,"
    "reading,cuddle,snack,tea,camp fire"
)


def occasion(it):
    when = random.choice(("night", "time", "night", "evening"))
    same = words(
        "{it} {when},its {it} {when},time for {it} {when},lets have a {it} {when},lets do {it} {when},"
        "start {it} {when},get ready for {it} {when},okay {it} {when} lets go,set things up for {it} {when},"
        "were having a {it} {when},{it} {when} everyone"
    )
    said = words(
        "{it} {when} was fun,how was {it} {when},when is {it} {when},we had {it} {when} yesterday,no {it} {when} today,"
        "{it} {when} is cancelled,i dont like {it},are you coming to {it} {when},{it} {when} is on friday,"
        "who came to {it} {when},{it} {when} is over,we never do {it} {when},what do you wear to {it} {when}"
    )
    return {"on": fill(same, it=it, when=when)}, fill(said, it=it, when=when)


household(OCCASIONS, occasion)

REPORTS = words(
    "sales numbers,traffic report,surf report,score,headlines,market update,my schedule,my agenda,my stats,my streak,"
    "word of the day,quote of the day,joke of the day,horoscope,bus times,train times,exchange rate,pollen count,"
    "server status,build status,visitor numbers,step count,battery levels,shopping list,lunch menu,football results"
)


def report(it):
    the = "" if it.startswith("my") else "the "
    same = words(
        "give me {the}{it},tell me {the}{it},read me {the}{it},whats {the}{it},show me {the}{it},"
        "lets hear {the}{it},i want {the}{it},{it} please,let me have {the}{it},how about {the}{it},"
        "can i get {the}{it},run me through {the}{it}"
    )
    said = words(
        "{the}{it} looked bad,who wrote {the}{it},delete {the}{it},i saw {the}{it} already,stop {the}{it},"
        "send {the}{it} to my boss,change {the}{it},{the}{it} was wrong,i dont care about {the}{it},"
        "she told me {the}{it},we discussed {the}{it},print {the}{it},skip {the}{it}"
    )
    return {"show": fill(same, it=it, the=the)}, fill(said, it=it, the=the)


household(REPORTS, report)


# ---- written by other people ----

# CLINC: a hundred people asked for the same thing in their own words. Only what needs no detail.
# score.ts tests on the intents in EXAM_INTENTS, so none of their sentences is in here.
EXAM_INTENTS = set(read(f"{HERE}/sentences/alike-clinc.json"))
SAME_INTENT = set(
    words(
        "roll_dice,fun_fact,who_made_you,how_old_are_you,are_you_a_bot,what_are_your_hobbies,where_are_you_from,"
        "who_do_you_work_for,what_can_i_ask_you,damaged_card,oil_change_how,oil_change_when,next_holiday,pto_balance,"
        "pto_request_status,rewards_balance,todo_list,taxes,w2,change_accent,change_ai_name,change_user_name,"
        "tire_pressure,tire_change,gas,order_checks,pin_change,direct_deposit,credit_limit,schedule_maintenance,"
        "insurance,last_maintenance,mpg,application_status,order_status,redeem_rewards,improve_credit_score,"
        "rollover_401k,gas_type"
    )
)
clinc = {}
for part in ("train", "val"):
    for t, intent in read(f"{DATA}/clinc/data_full.json")[part]:
        clinc.setdefault(intent, []).append(t)
assert EXAM_INTENTS <= set(clinc) and SAME_INTENT <= set(clinc)
elsewhere = [t for i, ts in clinc.items() if i not in EXAM_INTENTS | SAME_INTENT for t in ts]
for intent in sorted(SAME_INTENT):
    add(clinc[intent], pick(elsewhere, 100), "clinc")

# TaPaCo: sentences of Tatoeba that share a translation. It does not mind when something happens,
# whether it does or who asks, and this model must.
MARKS = [
    re.compile(p)
    for p in (
        r"\b(not|no|never|nobody|nothing|\w+nt|cannot|without)\b",
        r"\b(was|were|did|had|been|went|got|said|told|made|came|took|saw|\w{3,}ed)\b",
        r"^(what|when|where|who|whose|why|how|which|is|are|am|was|were|do|does|did|can|could|will|would|have|has|should|may)\b",
        r"\b(will|ill|youll|hell|shell|well|theyll|tomorrow|going to)\b",
        r"\b(i|im|ive|ill|id|my|me|we|our|us)\b",
        r"\b(he|hes|him|his|she|shes|her|tom|mary|they|them|their|theyre)\b",
        r"\b(on|off|start|stop|open|close|begin|end|up|down)\b",
    )
]
marks = lambda t: tuple(bool(m.search(t)) for m in MARKS)
table = pq.read_table(f"{DATA}/tapaco/en.parquet", columns=["paraphrase_set_id", "paraphrase"]).to_pydict()
tapaco = {}
for i, t in zip(table["paraphrase_set_id"], table["paraphrase"]):
    if 2 <= len(t.split()) <= 12:
        tapaco.setdefault(i, []).append(norm(t))
for said in tapaco.values():
    by = {}
    for t in dict.fromkeys(said):
        by.setdefault(marks(t), []).append(t)
    biggest = max(by.values(), key=len)
    add(pick(biggest, 8), [], "tapaco")

os.makedirs(OUT, exist_ok=True)
with open(f"{OUT}/pairs.json", "w") as f:
    json.dump(sets, f)
print(len(sets), Counter(s["s"] for s in sets), sum(len(s["same"]) for s in sets), sum(len(s["not"]) for s in sets))
