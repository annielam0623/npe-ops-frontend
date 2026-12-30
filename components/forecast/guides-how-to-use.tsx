/** Guides 标签自己的 How to use（样子同 how-to-use.tsx），页面最底，默认收起。 */
export function GuidesHowToUse() {
  return (
    <details
      data-guides-howto
      className="max-w-3xl rounded-[18px] border border-sky-400/20 bg-sky-400/[.06] px-5 py-4 text-sm leading-relaxed text-white"
    >
      <summary className="cursor-pointer font-semibold text-sky-300">
        📖 How to use — Guides
      </summary>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          <b>Guide roster</b> shows one week, Sunday to Saturday, one row per
          tour per day. Antelope, Bryce &amp; Zion, West Rim, South Rim and
          Hoover are always listed. VOF-H/D, Private and Multi-day show only on
          days with guests, a planned guide or a note.
        </li>
        <li>
          <b>Guests</b> is the same number as the Total on the Bus Tour tab.{" "}
          <b>Buses</b> is worked out from the guests per bus set in Settings →
          Products; once Canyon Coach Lines (CCL) posts its list, it is the
          number of buses on that list. <b>—</b> means there is no bus number to
          show. Private always shows —.
        </li>
        <li>
          Each bus needs one guide. A driver who also guides counts as a guide.
          Row colors: pink = not enough guides, orange = 2 or more buses with
          enough guides, white = everything else with guests, grey = no guests
          or closed.
        </li>
        <li>
          <b>Add a guide</b>: click <b>+ guide</b> and pick a name. Available
          guides are listed first, then guides who have not answered (grey),
          then guides who are OFF. If you pick someone who is OFF, you are asked
          to confirm. If the person is not on the list, type the name and add it
          as typed. The fourth guide and later go in the Guide 3 column.
        </li>
        <li>
          <b>Remove a guide</b>: click <b>✕</b> next to the name. Click{" "}
          <b>Undo</b> to keep them.
        </li>
        <li>
          <b>Notes</b>: click the cell and type. This is the same note as the
          Notes row on the Bus Tour tab. Changing it here changes it there.
        </li>
        <li>
          <b>Nothing is saved until you click Save.</b> Changes you have not
          saved have a dashed frame. Save stores all of them together. If one
          cannot be saved, none are, and that one gets a red frame.
        </li>
        <li>
          A name in red with <b>OFF</b> means the guide is off that day but is
          still planned. <b>Not matched</b> means the name does not fit exactly
          one HR record, so we cannot show whether that person is OFF.
        </li>
        <li>
          Once CCL posts its list for a day, the guides come from that list and
          cannot be changed here. Notes can still be changed. Past days are read
          only and show what was saved at 11:55 PM that night.
        </li>
        <li>
          <b>Monthly availability</b> shows every guide for a whole month: green
          = Available, red = OFF, grey = Not answered. The letters in a cell are
          the tour that guide is on that day. Click a cell to set Available or
          OFF for the guide, this week included, then Save. Once a day is
          answered it cannot go back to Not answered.
        </li>
        <li>
          Totals in the month: the right side counts each guide&rsquo;s days,
          the bottom counts guides per day. <b>Needed</b> does not include
          Private.
        </li>
        <li>
          Guides fill in their own days on <b>My availability</b>. They can
          change next Sunday and later; for this week they call the office.
          Every change is listed in the Action Log.
        </li>
      </ol>
    </details>
  );
}
