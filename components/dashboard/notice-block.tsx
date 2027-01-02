"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

import type { TasksModel } from "@/components/tasks/tasks-section";
import { describeError, isStatus } from "@/lib/api-errors";
import {
  fetchNotices,
  markNoticeRead,
  type ApiNotice,
} from "@/lib/notices-api";
import { laToday } from "@/lib/la-date";
import { emitNoticesChanged, onNoticesChanged } from "@/lib/notice-sync";
import { acceptPassOver } from "@/lib/tasks-api";
import type { DailyTask } from "@/types";

import { POLL_INTERVAL_MS } from "./config";
import { NoticeHistory } from "./notice-history";
import { NoticePanel, noticeCanGotIt, noticeIsSend } from "./notice-panel";
import type { BlockGate } from "./widget-gates";
import { setVisibleInterval } from "@/lib/visible-poll";

/**
 * Dashboard 的 Notice（Annie 2026-10-24 定死：问候行 → My shortcuts → Notice，之后才是其他块，不再问）。
 * 任务数据和 Notice 里待接受的交接是同一份（调用方取一次传进来），Accept 后任务立刻进 My tasks 清单。
 * 返回要画的 Notice 面板（不该显示就是 null）和是不是「员工视角、My tasks 并排在右边」（Annie 2026-10-24：Notice 只占一半宽，一半就够了）。
 */
export function useNoticeBlock(
  tasks: TasksModel,
  onUnauthorized: () => void,
  /** Super Admin 的「员工可见」开关（Annie 2026-10-25「把task和notice都加上开关」）。 */
  gate?: BlockGate,
): { panel: ReactNode; withTasks: boolean; handoverCount: number | null } {
  const { schedule, available, markRead, markAllRead } =
    useApiNotices(onUnauthorized);
  const [historyOpen, setHistoryOpen] = useState(false);

  const { handovers, isSupervisor, acceptingId, acceptError, accept } =
    useHandovers(tasks, onUnauthorized);

  const hasNotice = handovers.length > 0 || schedule.length > 0;
  const tasksGone =
    tasks.notReady ||
    tasks.state.kind === "forbidden" ||
    tasks.state.kind === "error";

  // 员工视角（任务框正常）：My tasks 放在 Notice 右边，没有要看的也写 "No new notices"（位置不跳）。
  // 任务框收起（后端没上线 / 没权限 / 出错）或主管视角（任务框是整行大表）：Notice 有内容才放，只占一半宽。
  const withTasks = !tasksGone && !isSupervisor;
  // 统计块「Handover to accept」：主管视角 / 任务框收起时没有这个概念（null = 不显示）。
  const handoverCount = withTasks ? handovers.length : null;
  // 通知接口可用时 Notice 一直在（今天没有也写 No new notices today.，右上角能 Check history）。
  if (!withTasks && !hasNotice && !available)
    return { panel: null, withTasks, handoverCount };

  return {
    withTasks,
    handoverCount,
    panel: (
      <>
        <NoticePanel
          handovers={handovers}
          schedule={schedule}
          acceptingId={acceptingId}
          error={acceptError}
          onAccept={(t) => void accept(t)}
          onGotIt={markRead}
          onMarkAllRead={markAllRead}
          onOpenHistory={available ? () => setHistoryOpen(true) : undefined}
          gate={gate}
        />
        {historyOpen ? (
          <NoticeHistory
            onClose={() => setHistoryOpen(false)}
            onGotIt={markRead}
            onUnauthorized={onUnauthorized}
          />
        ) : null}
      </>
    ),
  };
}

/** 待我接受的交接 + Accept（Dashboard 的 Notice 和顶栏铃铛共用）。 */
export function useHandovers(tasks: TasksModel, onUnauthorized: () => void) {
  const [acceptingId, setAcceptingId] = useState<number | null>(null);
  const [acceptError, setAcceptError] = useState("");

  const ready = tasks.state.kind === "ready" ? tasks.state.data : null;
  const isSupervisor = !!ready?.is_supervisor_view;
  // 交接只显示 24 小时内交出的（Annie 2026-10-25「交接就是24小时内的」）；超过的不显示，历史里也不列。
  const handovers: DailyTask[] =
    ready && !isSupervisor
      ? ready.pending_pass_overs.filter((t) => passedWithinADay(t))
      : [];

  async function accept(task: DailyTask) {
    if (acceptingId !== null) return;
    setAcceptingId(task.id);
    setAcceptError("");
    try {
      const updated = await acceptPassOver(task.id);
      tasks.handleChanged(updated);
      emitNoticesChanged(tasks.handleChanged);
    } catch (err) {
      if (isStatus(err, 401)) onUnauthorized();
      else setAcceptError(describeError(err));
    } finally {
      setAcceptingId(null);
    }
  }

  return { handovers, isSupervisor, acceptingId, acceptError, accept };
}

const DAY_MS = 24 * 3600 * 1000;

/** 交接是不是 24 小时内交出的（读不到交出时间的不显示）。 */
function passedWithinADay(task: DailyTask): boolean {
  const at = task.pass_over?.at ? Date.parse(task.pass_over.at) : NaN;
  return !Number.isNaN(at) && Date.now() - at <= DAY_MS;
}

/** 这条通知是不是今天（洛杉矶日期）来的。 */
function isToday(notice: ApiNotice): boolean {
  const ms = Date.parse(notice.created_at);
  return !Number.isNaN(ms) && laToday(new Date(ms)) === laToday();
}

/**
 * 通知类提醒：轮询；面板只放今天来的、没读的（Annie 2026-10-25「默认都是显示今天的」；以前没读的只在历史里）。
 * 接口没上线（404）就安静地当没有，也没有历史可看（available = false）。已读存服务端，点 Got it 先从面板拿掉。
 */
export function useApiNotices(
  onUnauthorized: () => void,
  /** bell = 顶栏铃铛的列表；Dashboard 不带。 */
  view?: "bell",
) {
  const [schedule, setSchedule] = useState<ApiNotice[]>([]);
  const [available, setAvailable] = useState(false);
  /** failed = 一次都没读到（铃铛的列表要说出来；Dashboard 照旧不吵）。 */
  const [status, setStatus] = useState<"loading" | "ok" | "failed">("loading");
  const loadRef = useRef<() => void>(() => {});
  // 点过已读的（id → 已读存好时最后发出的是第几次 GET；Infinity = 还在存）。在那之前发出的 GET，回包里这条还是没读，
  // 晚到会把它写回面板（要等下一次轮询才消），所以这些旧回包里跳过这条；别的提醒照收。
  const loadSeq = useRef(0);
  const readUpTo = useRef(new Map<number, number>());

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    try {
      const list = await fetchNotices(
        undefined,
        view ? { view, limit: 200 } : undefined,
      );
      // 有按钮要点的（B 期交接 handover_*）这次不接：交接仍走 /api/tasks/today，不在这里重复显示。
      setSchedule(
        list.filter(
          (n) =>
            !n.is_read &&
            seq > (readUpTo.current.get(n.id) ?? 0) &&
            // 同事发来的站内消息（type message）没读就一直在，不只今天的（Annie「Q2 A 在notice里」）。
            // 发送类（unsent_order / pickup_missing / pickup_time_choice）也一样：没发出去就一直在，只靠后端发送成功后清（Annie 2026-12-04）。
            (n.type === "message" ||
              noticeIsSend(n) ||
              (n.actions.length === 0 && isToday(n))),
        ),
      );
      setAvailable(true);
      setStatus("ok");
    } catch (error) {
      setStatus((s) => (s === "ok" ? s : "failed"));
      if (isStatus(error, 401)) onUnauthorized();
      else if (isStatus(error, 404)) {
        setSchedule([]);
        setAvailable(false);
      }
      // 其他错误：保留上一次的，下一轮再试，不吵 staff。
    }
  }, [onUnauthorized, view]);

  useEffect(() => {
    loadRef.current = () => void load();
    void load();
    const stop = setVisibleInterval(() => loadRef.current(), POLL_INTERVAL_MS);
    const off = onNoticesChanged(load, () => loadRef.current());
    return () => {
      stop();
      off();
    };
  }, [load]);

  /** 标一条已读：存着的时候和存好之前发出的 GET 都不能让它回来；没存上就放开，由调用方重拉让它回来。 */
  const saveRead = useCallback(async (id: number) => {
    readUpTo.current.set(id, Infinity);
    try {
      await markNoticeRead(id);
      readUpTo.current.set(id, loadSeq.current);
    } catch (error) {
      readUpTo.current.delete(id);
      throw error;
    }
  }, []);

  const markRead = useCallback(
    (notice: ApiNotice) => {
      setSchedule((prev) => prev.filter((n) => n.id !== notice.id));
      saveRead(notice.id).then(
        () => emitNoticesChanged(load),
        (error) => {
          if (isStatus(error, 401)) onUnauthorized();
          else void load(); // 没存上：重拉，让它回来。
        },
      );
    },
    [load, onUnauthorized, saveRead],
  );

  // Mark all as read 不碰发送类（Annie 2026-12-04「只有订单被发了以后才能从notice消掉」）：后端 /read-all 不分类型，
  // 所以不调它，改为把没读的、能 Got it 的逐条标已读（同面板外以前的没读的，也在这 200 条里）。
  const markAllRead = useCallback(() => {
    const shown = schedule.filter(noticeCanGotIt).map((n) => n.id);
    setSchedule((prev) => prev.filter((n) => !noticeCanGotIt(n)));
    // 名单还没拉回来前，面板上拿掉的这几条也不能被旧回包写回来。
    shown.forEach((id) => readUpTo.current.set(id, Infinity));
    (async () => {
      let unread: ApiNotice[];
      try {
        unread = await fetchNotices(undefined, { limit: 200, view });
      } catch (error) {
        shown.forEach((id) => readUpTo.current.delete(id)); // 没拉到：放开，下面重拉让它们回来。
        throw error;
      }
      // 不在没读名单里的已经读过了（例如在别处读的）；还没读的下面 saveRead 接着挡。
      shown.forEach((id) => readUpTo.current.set(id, loadSeq.current));
      await Promise.all(
        unread
          .filter((n) => !n.is_read && noticeCanGotIt(n))
          .map((n) => saveRead(n.id)),
      );
      emitNoticesChanged(load);
    })().catch((error) => {
      if (isStatus(error, 401)) onUnauthorized();
      else void load();
    });
  }, [load, onUnauthorized, saveRead, schedule, view]);

  return { schedule, available, status, markRead, markAllRead };
}
