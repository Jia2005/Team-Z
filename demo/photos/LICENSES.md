# Photographs in this folder

Six photographs of small Indian shops, used to exercise the live vision path. They are **not** a customer's shop and they are **not** the seeded demo shop (Shree Ganesh Kirana is invented). They are openly licensed pictures of other shops, downloaded unmodified.

Every one is Creative Commons Attribution-ShareAlike, which means attribution is required and any derivative must carry the same licence. The credit line to reproduce is given for each.

| File | Shows | Source | Author | Licence | Attribution |
|---|---|---|---|---|---|
| `01-kirana-shelves.jpg` | A village shop's shelves: sachets and packets hung in rows above a counter | [File:A Petty shop in village.jpg](https://commons.wikimedia.org/wiki/File:A_Petty_shop_in_village.jpg) | Thamizhpparithi Maari | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | **Required** |
| `02-stacked-stock.jpg` | Stacked steel utensils and wooden implements, floor to shelf | [File:A home utensil shop.jpg](https://commons.wikimedia.org/wiki/File:A_home_utensil_shop.jpg) | Thamizhpparithi Maari | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | **Required** |
| `03-stacked-stock-detail.jpg` | The same shop, closer: vessels, weighing pans, packed stock | [File:A home utensil shop 1.jpg](https://commons.wikimedia.org/wiki/File:A_home_utensil_shop_1.jpg) | Thamizhpparithi Maari | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | **Required** |
| `04-produce-sacks.jpg` | Sacks of grain and produce open to the street, priced by the scoop | [File:2010 Vegetable Shop ChinnaDharapuram , India.JPG](https://commons.wikimedia.org/wiki/File:2010_Vegetable_Shop_ChinnaDharapuram_,_India.JPG) | Ask27 | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | **Required** |
| `05-weighing-scale.jpg` | A mechanical weighing scale among vegetables: the equipment line in a register | [File:Weighing balance in a vegetable shop.jpg](https://commons.wikimedia.org/wiki/File:Weighing_balance_in_a_vegetable_shop.jpg) | Thamizhpparithi Maari | [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0) | **Required** |
| `06-shopfront-signage.jpg` | A shopfront with its signage: the shutter-and-frontage view | [File:Gupta MPONLINE & Internet Cafe.jpg](https://commons.wikimedia.org/wiki/File:Gupta_MPONLINE_%26_Internet_Cafe.jpg) | Ved Prakash Gupta | [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0) | **Required** |

Credit line for any of them: *"<author>, via Wikimedia Commons, <licence>"*.

## What this set does and does not cover

Covered: shelves with stock, stacked stock, produce in sacks, an item of equipment, and a shopfront with signage.

Not covered, because every openly licensed photograph of them I could find had people in the frame: a chest fridge or visi cooler, and a counter shot on its own. Under this build's own rule a photo with a face in it is not one it would send to a provider, so those were rejected rather than used. `03` is a second angle of the shop in `02` and is here to make six, not because it shows anything new.

## How they are used

The mock provider is still the default and reads nothing. To exercise the live path, open the walkthrough screen, add up to three of these files with the file picker, and set `VISION_PROVIDER`, `VISION_API_KEY` and `VISION_FACE_CHECK=acknowledged` first. The browser resizes each still to a 1024-pixel long edge before upload; three images is Groq's per-request limit and keeps a walk inside its free tier's token budget.
