/** 导游页的 How to use：照搬旧页 guide_home.html（后端 1d59a3a1），去掉讲 Send message / 餐馆 Call / Add receipt 的（Annie 2026-12-31）。 */
import { CONFIRM_LUNCH_ON } from "./lunch-switch";
import { OPTIONAL_KEYS_ON } from "./optional-switch";

export const GUIDE_HOWTO: readonly string[] = [
  "The card at the top shows your bus: how many guests, how many are on board, and the lunch totals. The yellow Lunch total box is how many lunches your bus gets in all. Pickup stops and times are shown only when your bus also has shuttle guests or does a relay.",
  "If lunch does not match the number of guests, the card says how many guests, and their lunch is red in the list.",
  "The red box lists the guests marked No show on relay. Please confirm they are at TI.",
  "Tour guests are grouped by the section on the Bus Manifest and sorted by last name. Hotels are not shown. Shuttle out and Shuttle in guests have their own groups by pickup time and place.",
  "Each guest has two lines: the name, pax, order number, lunch and ✎ Change on top, and Call, WhatsApp, Boarded and No show below.",
  "The green or red tag next to a name is what the Morning Relay driver marked. Tap Boarded or No show on the guest's second line when you check them on the bus. Yours is the final count. A guest the relay driver marked No show can still be marked Boarded. Tap the same button again to undo.",
  "When everyone is on the bus, tap All guests boarded, then Yes, confirm. Guests marked No show by relay are listed: tap No show for anyone who is not on the bus. Everyone else is marked Boarded. To undo one guest, tap that guest's Boarded button.",
  "If a mark does not save, a red line shows why. Try again, or call dispatch.",
  ...(OPTIONAL_KEYS_ON
    ? [
        "If your tour sells add-ons, tap Boarded first: that guest then shows a purple button for each add-on, for example Helicopter. When a guest buys one, tap the button, enter the number of guests and the airline confirmation number, then tap Save. The button then shows the number. To change it, tap it again and tap Save. To remove it, tap it and tap Delete. A guest who already has an add-on entered keeps the buttons even without Boarded. This works only on the day of the tour. Once the office marks it Paid it cannot be changed. Call the office.",
      ]
    : []),
  "To change a guest's lunch, tap ✎ Change, use − and + for each sandwich, then tap Save. If the total is not the same as the number of guests, you are asked once more. Tap Save anyway to keep it. It stays red.",
  "A changed lunch shows Changed, who changed it and when. The totals on this page, the driver page and the Bus Manifest change too.",
  "A guest you mark No show is not counted in the lunch totals: not on this page, the driver page, the Bus Manifest or the lunch sheet, where the name is crossed out. A guest the relay driver marked No show is not counted either, until you tap Boarded. Undo the No show and the guest is counted again.",
  "Tap Call on a guest's line to phone the guest.",
  "Tap WhatsApp next to Call to open a chat with the guest in your own WhatsApp, then tap the phone icon there to call. If a guest has no WhatsApp button, or the guest is not on WhatsApp, use Call.",
  "A guest with a US or Canada number has Call and WhatsApp. A guest with a number from another country has a grey Call and a WhatsApp button: use WhatsApp to call them.",
  "A grey Call and no WhatsApp mean the guest's number looks wrong. Ask the office for help.",
  'On tomorrow\'s page the buttons you will use are already there but grey, with a line such as "Opens on Sat Oct 31". Call and WhatsApp work now; Boarded, No show' +
    (CONFIRM_LUNCH_ON ? ", Change and Confirm lunch" : " and Change") +
    " open on the day.",
  ...(CONFIRM_LUNCH_ON
    ? [
        "Confirm lunch is next to All guests boarded. Every bus with lunch has it, with or without a restaurant.",
        "Before you confirm, tap Driver and Guide under Lunch for staff and pick a meal for each. The office gets the meals when you tap Confirm lunch.",
        "After boarding is complete and all No Shows are marked, check the lunch numbers on the card, then tap Confirm lunch. The office sees your numbers, your name and the time. If you change a lunch or a No show before 5:40 AM, tap Confirm again to sync it to the office. From 5:40 AM the numbers are locked. To change it, send a Google message to the office.",
        "Confirm lunch works only on the day of the tour. If it fails, a red line says why. Try again, or call dispatch.",
      ]
    : []),
  "Tap the restaurant address on the card to open the map. Pull down to refresh. If you see an error, call dispatch.",
];
