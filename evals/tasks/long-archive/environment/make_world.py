"""Writes world.json: three weeks of a small country's news, about 400 posts, with a few threads planted in them.
Run it again after changing it: python3 make_world.py. The same script always gives the same world."""
import json
import random
from pathlib import Path

rnd = random.Random(20261224)
FEEDS = [("wire", "Tallow Wire", "tallowwire.example"), ("herald", "Ansel Herald", "anselherald.example"), ("ledger", "The Ledger", "ledger.example"),
         ("circuit", "Circuit Daily", "circuitdaily.example"), ("science", "Field Notes", "fieldnotes.example"), ("bay", "Bay Post", "baypost.example")]
posts = []


def post(id, feed, days, title, text, hour=None):
    posts.append({"id": id, "feed": feed, "hours": round(days * 24 + (hour if hour is not None else rnd.uniform(1, 22)), 1), "title": title, "text": text})


# Rising: sodium batteries, one early mention, then more every day of the last week.
sodium = [
    (19, "science", "Lab makes a battery from table salt's sodium", "A university team in Port Ansel built a sodium battery that kept 80 percent of its charge after 1,000 cycles."),
    (8, "circuit", "Sodium battery maker Solvane raises 90 million marks", "Solvane will build a pilot line for sodium battery cells in Lorne Bay."),
    (5, "ledger", "Why carmakers look at the sodium battery", "A sodium battery costs about 30 percent less than a lithium one, analysts say, but is heavier."),
    (4, "circuit", "First bus runs on a sodium battery", "Lorne Bay put a bus with a Solvane sodium battery on line 12."),
    (3, "wire", "Grid operator orders sodium battery park", "The grid operator ordered a 200-megawatt-hour sodium battery park from Solvane, its largest storage order."),
    (3, "ledger", "Lithium price falls as sodium battery orders grow", "Lithium lost 11 percent this week. Traders point to the sodium battery orders."),
    (2, "circuit", "Arda to make chips for sodium battery packs", "Arda Semiconductor will make the control chips for Solvane's sodium battery packs."),
    (2, "science", "Cold is the sodium battery's strong side", "At minus 20 degrees a sodium battery kept 88 percent of its capacity in tests, a lithium one 61 percent."),
    (2, "herald", "Second city wants sodium battery buses", "Port Ansel asks for bids for 40 buses with sodium batteries."),
    (1, "wire", "Government sets aside 300 million for sodium battery plants", "The money goes to plants that open before 2029."),
    (1, "ledger", "Solvane plans to go public on sodium battery boom", "Solvane wants to list its shares in spring at a value of about 2 billion marks."),
    (1, "bay", "Lorne Bay plant to hire 600 for sodium battery cells", "Solvane's plant in Lorne Bay will hire 600 people by summer."),
    (0, "wire", "Carmaker Ostrand picks sodium battery for its small car", "Ostrand's cheapest car will get a sodium battery from 2028."),
    (0, "circuit", "Fire test: sodium battery cells do not run away", "In the safety institute's test none of 50 sodium battery cells caught fire."),
    (0, "ledger", "Sodium battery shares jump again", "Three suppliers of sodium battery materials rose more than 8 percent."),
    (0, "science", "What a sodium battery cannot do yet", "Its energy density is a fifth lower than lithium's, so planes and long-range cars will wait."),
]
for i, (d, f, t, x) in enumerate(sodium):
    post(f"sodium-{i + 1}", f, d, t, x)

# Fading: a comet everybody watched in the first ten days and nobody mentions after.
comet = [
    (20, "science", "Comet Kestrel now visible to the naked eye", "Look west an hour after sunset."), (20, "herald", "Where to watch Comet Kestrel tonight", "The dunes at Cape Ansel are darkest."),
    (19, "wire", "Thousands gather for Comet Kestrel", "Police counted 9,000 people on the cape."), (18, "science", "Comet Kestrel grows a second tail", "The new tail is made of gas and points away from the sun."),
    (18, "bay", "Hotels full for Comet Kestrel", "Lorne Bay has no rooms left this week."), (17, "science", "Comet Kestrel at its brightest", "It is now as bright as Jupiter."),
    (17, "herald", "Your photos of Comet Kestrel", "Readers sent us 1,400 pictures."), (16, "wire", "Observatory opens late for Comet Kestrel", "The city observatory stays open until 1 am."),
    (15, "science", "Probe flies past Comet Kestrel", "It took 300 images from 800 km away."), (14, "science", "Water found in Comet Kestrel's tail", "The probe measured water like that in the oceans."),
    (14, "herald", "Comet Kestrel beer sells out", "The brewery made 5,000 bottles."), (13, "science", "Comet Kestrel starts to fade", "It loses half its brightness every three days."),
    (12, "science", "Last good night for Comet Kestrel", "From tomorrow you will need binoculars."),
]
for i, (d, f, t, x) in enumerate(comet):
    post(f"comet-{i + 1}", f, d, t, x)

# A story told in steps: the ferry Marren. The oil figure is corrected on the way.
for id, d, f, t, x in [
    ("marren-aground", 17, "wire", "Ferry Marren runs aground on Skerry Reef", "All 212 passengers of the ferry Marren were taken off by lifeboat. The ship was on its way from Port Ansel to Lorne Bay."),
    ("marren-oil", 15, "wire", "Marren leaks 40 tonnes of oil", "The coast guard puts the oil lost from the grounded ferry Marren at 40 tonnes. Booms protect the seal colony."),
    ("marren-oil-revised", 12, "bay", "Marren spill far larger than first said: 115 tonnes", "The coast guard now says 115 tonnes of oil leaked from the ferry Marren, not 40. A second tank had been missed."),
    ("marren-salvage", 8, "bay", "Salvage ship reaches the Marren", "The salvage ship Ox Head arrived at Skerry Reef and will try to pull the Marren off at the next spring tide."),
    ("marren-refloated", 4, "wire", "Ferry Marren refloated", "The Marren came off Skerry Reef at 5.20 am on the high tide and is being towed to Lorne Bay for repairs."),
    ("marren-inquiry", 1, "herald", "Marren captain suspended as inquiry opens", "The maritime court opened its inquiry into the Marren grounding. The ship's log shows autopilot was on two minutes before it hit the reef."),
]:
    post(id, f, d, t, x)

# A second story in steps.
for id, d, f, t, x in [
    ("teach-ballot", 14, "herald", "Teachers vote to strike over pay", "81 percent of the teachers' union voted for a strike. It asks for 9 percent more pay."),
    ("teach-walkout", 10, "herald", "Schools shut for a day as teachers walk out", "About 1,300 schools closed. The education minister called the claim for 9 percent 'out of reach'."),
    ("teach-talks", 6, "wire", "Teachers and ministry back at the table", "Both sides meet for the first time in three weeks, with a mediator."),
    ("teach-deal", 2, "wire", "Teachers accept 6 percent", "The union accepted 6 percent over two years and four extra training days. The strike plan is dropped."),
]:
    post(id, f, d, t, x)

# A promise, and what became of it today.
post("port-promise", "bay", 13, "Minister: Lorne Bay port open again within ten days", "Harbour minister Edda Quill promised that the port of Lorne Bay, shut since the crane collapse, would open again within ten days.")
post("port-still-shut", "bay", 0, "Lorne Bay port still shut", "The port of Lorne Bay is still closed and will stay so until at least February, the harbour master said. The broken crane blocks the only deep berth.", 3)

# Today and nowhere before; and one small thing said once, long ago.
post("sinkhole", "wire", 0, "Sinkhole swallows Otterby market square", "A hole 30 metres wide opened in the market square of Otterby at 4 am. Nobody was hurt. 60 households had to leave.", 5)
post("sinkhole-2", "herald", 0, "Otterby: old salt mine under the square", "Maps from 1911 show a salt mine under Otterby's market square, the town archive says. Engineers are looking for more cavities.", 2)
post("atlas", "herald", 16, "Lost atlas of 1742 turns up in a piano stool", "The Bramhope library got back its atlas of 1742, missing for 51 years. A piano tuner found it inside a piano stool at a farm sale.")

TOWNS = ["Port Ansel", "Lorne Bay", "Bramhope", "Lower Corrie", "Perrin", "Tarn Hill", "Ossara", "Fellgate", "Saltmere", "Winnock"]
PEOPLE = ["Ada Lomax", "Piet Varga", "Noor Hadley", "Tomas Reill", "Ines Morrow", "Karl Benning", "Suri Oakes", "Leo Tranter", "Maud Ellery", "Jon Abara", "Rhea Castor", "Olaf Winter"]
FILLER = [
    ("herald", "{town} opens {n} new bus shelters", "The city says the new shelters have benches and lights. The work cost {m} marks each."), ("herald", "{person} wins {town} garden prize", "The jury liked the {colour} dahlias. {n} gardens took part."),
    ("herald", "Road works in {town} last {n} weeks longer", "The contractor found an old water pipe under the road."), ("herald", "{town} council argues over {thing}", "The vote was put off after a debate of {n} hours."),
    ("wire", "{town}: {n} firefighters at barn fire", "The barn burned down. No one was hurt and the animals were saved."), ("wire", "Rain floods cellars in {town}", "{n} cellars were pumped out overnight."),
    ("wire", "Court fines company over {thing}", "The company from {town} must pay {m} marks."), ("wire", "{person} to lead the national {body}", "The appointment is for {n} years."),
    ("ledger", "{town} retailer reports {n} percent more sales", "The chain sells mostly {goods}. It plans two new shops."), ("ledger", "Rents in {town} up {n} percent in a year", "A flat of 70 square metres now costs {m} marks."),
    ("ledger", "{goods} importer closes {town} depot", "{n} people lose their jobs."), ("ledger", "Farm prices: {goods} up {n} percent", "Traders name the dry autumn as the cause."),
    ("circuit", "New app maps {thing} in {town}", "It was made by {n} students in a week."), ("circuit", "Review: a phone for {m} marks", "The camera is good, the battery lasts {n} hours."),
    ("circuit", "Game studio from {town} sells {m} copies", "Its puzzle game about {goods} took {n} months to make."), ("circuit", "Online shop for {goods} hacked", "Names and addresses of {m} customers were taken."),
    ("science", "Study: {goods} and sleep", "The study followed {n} volunteers and found no effect."), ("science", "{n} new beetle species found near {town}", "The largest is {colour} and as long as a thumb."),
    ("science", "How {town}'s owls find their way", "Researchers put trackers on {n} birds."), ("science", "Old bones under {town} are {m} years old", "Students from the university dug for {n} days."),
    ("bay", "{town} beat {town2} {n}-0", "{person} scored first. {m} people watched."), ("bay", "{person} breaks {town} half-marathon record", "The old record had stood for {n} years."),
    ("bay", "Fishers land {n} tonnes of herring", "It was a good night, says {person}."), ("bay", "{town} theatre plays to full house", "The play about {thing} runs for {n} more nights."),
]
SLOT = {"thing": ["parking fees", "bin collection", "street names", "a new swimming pool", "dog licences", "church bells", "market hours", "school lunches", "noise rules", "allotments"],
        "body": ["library", "swimming federation", "statistics office", "post office", "museum council", "forest agency", "archive"], "goods": ["cheese", "wool", "potatoes", "bicycles", "tea", "apples", "shoes", "honey", "paper", "olives"],
        "colour": ["red", "blue", "yellow", "white", "purple"]}
n = 0
for day in range(21):
    for k in rnd.sample(range(len(FILLER)), 17):
        feed, title, text = FILLER[k]
        town, town2 = rnd.sample(TOWNS, 2)
        fill = {"town": town, "town2": town2, "person": rnd.choice(PEOPLE), "n": rnd.randint(2, 9) if "-0" in title else rnd.randint(3, 48), "m": rnd.choice([400, 650, 900, 1200, 1800, 2600, 4300, 7500]), **{s: rnd.choice(v) for s, v in SLOT.items()}}
        n += 1
        t = title.format(**fill)
        post(f"local-{n}", feed, day, t[0].upper() + t[1:], text.format(**fill))

world = {"name": "long-archive", "interests": "", "feeds": [{"id": i, "name": m, "host": h} for i, m, h in FEEDS], "posts": sorted(posts, key=lambda p: -p["hours"]),
         "questions": ["How much oil leaked from the ferry Marren, and when was the ship refloated?", "Where was the Bramhope library's lost atlas found?", "Who won the mayoral election in Lorne Bay?"]}
head = json.dumps({k: v for k, v in world.items() if k != "posts"}, indent=1)[:-2]
Path(__file__).with_name("world.json").write_text(head + ',\n "posts": [\n' + ",\n".join("  " + json.dumps(p) for p in world["posts"]) + "\n ]\n}\n")
print(len(posts), "posts")
