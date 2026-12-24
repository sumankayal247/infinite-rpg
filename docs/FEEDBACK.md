# Playtest feedback and what changed

Six reviews (player, tester, veteran developer, D&D player, critic, hardcore player), merged and de-duplicated. The number is how many reviewers raised it, where more than one did.

## Fixed: bugs

| Complaint | Change |
|---|---|
| Haggling and other rolls could crash the page | Dice window handles a roll that is cleared while it is open |
| Opening the build screen over a victory, death or event window locked the game or lost the reward | It only opens when nothing else needs an answer |
| Level-up never appeared after a dungeon fight | It opens once the room is finished |
| Quitting mid-fight escaped it with HP restored, even in hardcore | Fights are saved before each turn is animated and resume where they stopped |
| Enter on the death screen erased the Legacy heir | Enter continues as the heir; restarting a run asks first |
| Legacy counted shards twice; dead companions could be rehired; two gather quests were paid from one set of items | Fixed |
| Winning any fight that followed a conversation killed that NPC | Only someone you chose to attack can die |
| "probably" was read as *rob*, "believe" as *lie* | Whole-word matching, plus a live "Reads as" preview with odds |
| Buffs ran a round short, spells kept you hidden, several descriptions did not match their effects | Fixed |
| The build failed without a database | The database is only used when one is configured |

## Fixed: balance

| Complaint | Change |
|---|---|
| First boss was close to unwinnable alone and easy with two free companions (3) | Boss strength scales with party size; companions charge a fee |
| Death cost far more gold than a new hero has (3) | The first resurrection takes what you carry; later ones cost more |
| No recovery between rooms | 25% HP after each win, and a rest room on the layer before every boss |
| Haggle could be retried by reopening the shop | One deal per merchant per day |
| Casters outclassed fighters | Extra Attack at level 5 for warrior, rogue, ranger and paladin; Fireball has a cooldown |
| "Throw sand" disabled bosses for free | Bosses and elites get a save, and repeating a trick gets harder |
| Long messages counted as clever | The bonus needs something true: what they value or fear, a clue, or an item you carry |
| Loot was dull | Found gear can carry one of ten magical affixes |

## Fixed: interface

| Complaint | Change |
|---|---|
| Phone layout was unusable (4) | Separate layouts for upright and sideways phones |
| Map icons were cryptic and tiny (4) | New labelled map with a description of the selected room |
| No guidance for new players (4) | "Next" line in town and short tips in the first three fights |
| Hard to judge a move | Hit chance and damage on Attack, enemy intent, odds on event choices, a warning before walking into a hazard |
| Every button looked equally important | Gold is kept for the main action |
| Typewriter font and scanlines were tiring | New fonts; scanlines are off by default |
| Combat was slow | Normal, fast and instant speeds, remembered between sessions |
| Debug text, a stray Close button, victory closing by itself, unlabelled steal button | Fixed |

## Fixed: content

Every conversation offers its own choices and pays out its own stake. There are 21 new rooms (obstacles, traps, puzzles, lore and choices), more narration, and recently seen rooms are skipped.

## Added: boss fights

Each boss has its own mechanic, announced a turn ahead, and changes partway through the fight.

| Boss | What it does | The answer |
|---|---|---|
| Grumblerot, Goblin King | Calls guards and hides behind them for half damage | Clear the guards |
| Grist the Butcher | Marks squares for a cleaver drop, later hooks you in first | Step out; a miss leaves him open |
| Vessa, the Web Queen | Lays eggs that hatch, later webs the floor | Break the eggs; fire helps |
| Vorath the Pale | A phylactery heals him and revives him once | Break it, which also stuns him |
| Frostmaw | Avalanche hits everywhere but one gap, later wears ice armour | Reach the gap; use fire, a critical or a Shove |
| Archon Veyl | Sings three verses, then a blast nobody can dodge | Deal enough damage in one round, or Defend |
| Cinderwing | Takes off and strafes, later floods the edges with magma | Get clear, or hurt her enough to knock her down |
| The Starless One | Pulls everyone in and collapses the centre, summons your reflection | Walk out before it lands |

# Second round

The same six perspectives played the updated game. This round was about more to do, more events and more mechanics.

## Added: things to do

| Feature | What it is |
|---|---|
| Happening now | Raids, festivals, plagues and other world events appear in town as scenes you can act on, with consequences that can return days later |
| 48 written scenes, 138 choices | On the road, in town, in dungeons and with companions. Each option shows its odds, cost or fight |
| Companion quests | Every companion has a two-part personal quest that ends in a lasting perk |
| The Endless Rift | From level 4: floor after floor, a gift after each one, a boss with a relic every fifth |
| Relics | 16 of them, claimed from bosses. Wear two, or three with a Trophy Hall |
| Home | Six rooms with three levels each. They pass on to your heirs |
| Mastery | At levels 6, 9, 12 and 15, permanently change one ability |
| Dungeon omens | Eight conditions that change every fight in a dungeon for a reward |
| Elite traits | Six, such as Volatile (explodes) and Warlord (empowers allies) |
| Enchanting and tavern dice | New uses for gold and Mystic Dust |
| Endings | Three ways to finish after the Starless One, with an epilogue. Two let you play on |
| Oaths and a Legacy shop | Harder runs for more shards, and something to spend shards on |

## Fixed

| Complaint | Change |
|---|---|
| Quitting while the dice rolled avoided a bad result | The result is saved before the dice are shown, and a fight you owe starts when you return |
| Theft and haggling could be retried by reloading | One try each per day |
| A dungeon that monsters moved back into had no boss and could not be cleared | Fixed, and old saves are repaired |
| Long trips and rests skipped world events | Each day is played out in turn |
| A quest room could be missed for good | It is marked on the map and you can go back for it |
| Winning a talk was sometimes unrelated to what was at stake | Choices act on the scene they belong to |
| Pop-ups could slide sideways on phones, and Victory was cut off in upright fights | Fixed |
| Heirs forgot their abilities; one with no feats left was still asked to choose | Fixed |
| Later fights were too easy | Tougher foes from level 4 in scenes and, if you have companions, from level 6 in dungeons |

## Kept because reviewers liked it

Title art and backdrops, pixel sprites, visible dice, the branching map, tactical combat, NPC memory, the living world, and resurrection with scars.

## Not done

- New sprite art, animations and music
- More companions and regions
- Ordinary fights are still easy with two companions; bosses and deep Rift floors are the real test
- Hazard labels can overlap when two hazards share a square
- Smaller first download, and splitting up the large source files
