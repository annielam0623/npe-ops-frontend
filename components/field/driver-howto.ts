/** 司机页最下面的 How to use，照旧模板 driver_home.html（后端 1d59a3a1），去掉讲 Send message / 餐馆 Call / Add receipt 的（Annie 2026-12-31）。 */

import { CONFIRM_LUNCH_ON } from "./lunch-switch";
import { OPTIONAL_KEYS_ON } from "./optional-switch";

export const DRIVER_HOWTO: readonly string[] = [
  "Your runs for the day are shown one under the other. If you have more than one, each starts with a line showing the run type, the tour and the time.",
  "The link in the text from dispatch opens the day it names, so you can check tomorrow's run the evening before. You can mark guests only on the day itself.",
  'On tomorrow\'s page the buttons you will use are already there but grey, with a line such as "Opens on Sat Oct 31". Call, WhatsApp and Text work now; Picked up, Boarded, No show' +
    (CONFIRM_LUNCH_ON ? ", Change and Confirm lunch" : " and Change") +
    " open on the day.",
  "On a Morning Relay run the guests are grouped by hotel, in pickup-time order. Each hotel block shows its pickup time, the number of guests and the number of bookings. On the right of each guest, Checked in shows when the guest tapped the check-in link, or Not checked in. Tap Call to phone the guest. Tap Picked up when a guest gets in, or No show if they are not there. The guide at Treasure Island sees who was a no show.",
  'A "Farm out" group under a Morning Relay run means those guests go to a partner company, not our tour bus. Pick them up the same way, then hand them off to the partner — there is no Picked up / No show button and no phone number for them.',
  "On a bus tour run the card at the top shows the guests, pickup stops, your vehicle and the lunch totals (no pickup times). The yellow Lunch total box is how many lunches your bus gets in all; No lunch is not in it. Guests who board in Las Vegas are grouped by the sections of the Bus Manifest and sorted by last name; their hotel is shown next to the order number, with no time. Guests who board outside Las Vegas, and shuttle guests, are listed after them by pickup time and place. A red line means the relay driver did not pick that guest up at the hotel.",
  "When the office sends you the Bus Manifest, a Print version button appears next to your vehicle number. Tap it to see the final printed manifest, then tap ‹ Back to return. It is view only. Turn the iPad sideways to read it; on a phone tap View anyway. If the office changes the manifest, they send it again and the button shows the new one.",
  "Guests marked No show are not counted in the lunch totals. A guest the relay driver marked No show is counted again once marked Boarded on the bus.",
  "If your bus tour has a separate guide, you see only the numbers: guests on the bus, how many board at Treasure Island, how many the relay cars bring, and the no shows your guide has marked. The guide has the guest list and contacts the guests, so there is no guest list, no Text button and no Messages for that bus. Shuttle pickups are listed with time and place. Your lunch shows the meal your guide picked for you.",
  "If you drive and guide the bus yourself, your list is the same as the guide's. The card shows the guests and the lunch totals; pickup stops and times are shown only when the bus also has shuttle guests or does a relay. Tour guests are grouped by the sections of the Bus Manifest and sorted by last name, with no hotel and no time. Shuttle guests are listed by pickup time and place. Each guest has two lines: the name, pax, ticket types (such as Adult or Child), order number, lunch and ✎ Change on top, and Call, WhatsApp, Text, Boarded and No show below.",
  "On that bus, when everyone is on board, tap All guests boarded, then Yes, confirm. Guests marked No show by relay are listed: tap No show for anyone who is not on the bus. Everyone else is marked Boarded. To undo one guest, tap that guest's Boarded button.",
  "On that bus you can change a guest's lunch: tap ✎ Change, use − and + for each sandwich, then tap Save. If the total is not the same as the number of guests, you are asked once more. Tap Save anyway to keep it. It stays red. A changed lunch shows Changed, who changed it and when, and the lunch totals change too.",
  (CONFIRM_LUNCH_ON
    ? "On that bus, Confirm lunch is next to All guests boarded. Every bus with lunch has it, with or without a restaurant. When the tour"
    : "On that bus, when the tour") +
    " has a restaurant, the card at the top shows its name and address. Tap the address to open the map.",
  ...(CONFIRM_LUNCH_ON
    ? [
        "On that bus, before you confirm, tap Driver Guide under Lunch for staff and pick your meal. The office gets it when you tap Confirm lunch.",
        "On that bus, after boarding is complete and all No Shows are marked, check the lunch numbers on the card, then tap Confirm lunch. The office sees your numbers, your name and the time. If you change a lunch or a No show before 5:40 AM, tap Confirm again to sync it to the office. From 5:40 AM the numbers are locked. To change it, send a Google message to the office. Confirm lunch works only on the day of the tour. If it fails, a red line says why. Try again, or call dispatch.",
      ]
    : []),
  ...(OPTIONAL_KEYS_ON
    ? [
        "On that bus, if the tour sells add-ons, tap Boarded first: that guest then shows a purple button for each add-on, for example Helicopter. When a guest buys one, tap the button, enter the number of guests and the airline confirmation number, then tap Save. The button then shows the number. To change it, tap it again and tap Save. To remove it, tap it and tap Delete. A guest who already has an add-on entered keeps the buttons even without Boarded. This works only on the day of the tour. Once the office marks it Paid it cannot be changed. Call the office.",
      ]
    : []),
  "When a guest gets on, tap Boarded. If a guest does not come, tap No show. Tap the same button again to undo.",
  "The line under the summary at the top counts the guests picked up or on board, and the no shows.",
  "A white box under a guest is a text from that guest you have not opened yet. A red dot on Text means the same. The red number on the Messages tab counts the guests with unread texts.",
  "Tap Text, or open the Messages tab and tap a guest, to see the conversation: the guest's texts, your replies and the office's replies. A guest message marked \"via web\" was sent from the guest's confirmation link, not by text. Opening it marks it as read.",
  "A conversation starts with the morning pickup text or email from the office, or with your first reply to that guest on the day of the run, whichever comes first. Your replies and the guest's answers show here. Anything the guest wrote before that stays with the office. After your pickup round ends, new messages may go only to the office, unless you message the guest again.",
  "To answer, tap one of the blue replies under the conversation. It is sent right away from the company number. You cannot type your own text; if you need to say more, tap Call. You can send only on the day of the run.",
  'If a reply shows "not delivered" or a red error, call the guest or the office.',
  'Can\'t find your guest at the pickup point? Tap the "can\'t find you" reply. The text ends with a "Walk to your bus" link. The guest taps it to get walking directions to your bus in Google Maps or Apple Maps. Stay where you are for a few minutes so the guest can walk to you.',
  'If you see "Sent without bus map", the text still went out, just without the link. Wait for the guest to reply, or call the guest or the office.',
  "Tap WhatsApp next to Call to open a chat with the guest in your own WhatsApp, then tap the phone icon there to call. If a guest has no WhatsApp button, or the guest is not on WhatsApp, use Call or Text.",
  "A guest with a US or Canada number has Call and WhatsApp. A guest with a number from another country has a grey Call and a WhatsApp button: use WhatsApp to call them. Text works as usual.",
  'A grey Call button, no WhatsApp and a crossed-out phone number mean the guest\'s number looks wrong. Text still works: your message goes to the guest by email instead. If the guest has no email either, you will see "Call the office".',
  "If a message says some guests have no bus yet, or you see a red error, call dispatch.",
];
