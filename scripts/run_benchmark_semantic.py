"""
Benchmark cho luồng có từ điển nghiệp vụ (trang /semantic-layer), so với luồng cũ.

run_bennmark.py chỉ chấm "ra đúng số". Bộ câu ở config/benchmark_qldt_semantic.json đo thêm việc
hiểu đúng nghiệp vụ, nên mỗi câu chấm tối đa 4 tiêu chí:

  - số       : tập kết quả khớp gold_sql hoặc một câu trong gold_sql_alt (câu có hai cách hiểu đều chấp nhận).
               Khoan dung: được thừa cột, làm tròn khác, đổi thứ tự cột / dòng (xem _same_rows). Cột "số chặt"
               giữ cách chấm cũ (đúng từng ô) để so với các lần đo trước. gold_sql = null → không chấm số.
               expect_unanswerable = true → đạt khi hệ thống nói không trả lời được / hỏi lại / không ra SQL;
  - chỉ tiêu : semantic_plan.metric == expect_metric          (chỉ luồng mới; null = không chấm);
  - giá trị  : mọi [bảng, cột, giá trị] trong expect_values có trong semantic_plan.values
                                                              (chỉ luồng mới; rỗng = không chấm);
  - trả lời  : câu trả lời chứa mọi cụm trong answer_must_contain (bỏ dấu, không phân biệt hoa
               thường; một cụm ghi được nhiều cách nói ngăn bằng "|"; rỗng = không chấm).

Một câu ĐẠT khi mọi tiêu chí được chấm đều đúng.

Chạy (graph gọi trực tiếp: không lưu lịch sử chat, không đụng cờ của site đang chạy):
    docker exec nlsql_app python -m scripts.run_benchmark_semantic                  # cả mới lẫn cũ
    docker exec nlsql_app python -m scripts.run_benchmark_semantic --mode new --limit 3
    docker exec nlsql_app python -m scripts.run_benchmark_semantic --check-gold     # chỉ chạy gold_sql, không gọi LLM
    docker exec nlsql_app python -m scripts.run_benchmark_semantic --out /app/bench.json
    docker exec nlsql_app python -m scripts.run_benchmark_semantic --file config/benchmark_qldt_eval.json --mode new

Đổi mô hình cho riêng một lần chạy (không sửa .env):
    docker exec -e OPENAI_MODEL=gpt-4o-mini -e SQL_GEN_MODEL=gpt-4o-mini nlsql_app python -m scripts.run_benchmark_semantic --limit 1

Cuối mỗi lần chạy in số token thật OpenAI trả về và tiền ước theo bảng giá PRICES (chưa tính embedding,
rất nhỏ). Bảng giá chép từ trang tổng hợp — đối chiếu platform.openai.com/docs/pricing khi cần chính xác.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import logging
import time
from collections import defaultdict
from decimal import Decimal
from itertools import product
from pathlib import Path
from typing import Any

from langchain_core.callbacks import AsyncCallbackHandler

from config import get_settings
from graph.builder import build_graph
from scripts.run_bennmark import _normalise, _run_sql
from utils.text_norm import normalize

logging.basicConfig(level=logging.WARNING)
logging.disable(logging.WARNING)  # log của từng node làm rối bảng kết quả

settings = get_settings()
DEFAULT_FILE = Path(__file__).resolve().parent.parent / "config" / "benchmark_qldt_semantic.json"
MODES = {"new": True, "old": False}  # tên → semantic_dictionary_enabled


# USD / 1 triệu token (vào, ra). Token suy nghĩ (reasoning) của dòng GPT-5 tính như token ra.
PRICES = {"gpt-4o-mini": (0.15, 0.60), "gpt-5.4-mini": (0.75, 4.50), "gpt-5.4": (2.50, 15.00)}


class TokenCounter(AsyncCallbackHandler):
    """Cộng token thật của mọi lượt gọi LLM trong graph, theo từng mô hình."""

    def __init__(self) -> None:
        self.usage: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0])  # vào, ra, lượt

    async def on_llm_end(self, response, **kwargs) -> None:
        model = (response.llm_output or {}).get("model_name", "?")
        for gen in response.generations:
            for g in gen:
                meta = getattr(getattr(g, "message", None), "usage_metadata", None) or {}
                u = self.usage[model]
                u[0] += meta.get("input_tokens", 0)
                u[1] += meta.get("output_tokens", 0)
                u[2] += 1

    def report(self, vnd_rate: float) -> str:
        lines, total = [], 0.0
        for model, (inp, out, calls) in sorted(self.usage.items()):
            price = next((p for name, p in sorted(PRICES.items(), key=lambda x: -len(x[0])) if model.startswith(name)), None)
            usd = (inp * price[0] + out * price[1]) / 1e6 if price else 0.0
            total += usd
            cost = f"${usd:.4f} ≈ {usd * vnd_rate:,.0f} đ" if price else "chưa có giá"
            lines.append(f"  {model:<24} {calls:>3} lượt · vào {inp:>8,} · ra {out:>7,} token · {cost}")
        lines.append(f"  {'TỔNG':<24} ${total:.4f} ≈ {total * vnd_rate:,.0f} đ  (tỉ giá {vnd_rate:,.0f} đ/USD)")
        return "\n".join(lines).replace(",", ".")


def _strict_same(gold: list[tuple], pred: list[tuple]) -> bool:
    """Cách chấm cũ (giữ làm cột "chặt" để so với các lần đo trước): đúng từng ô dạng chuỗi, cho phép đổi thứ tự cột."""
    if _normalise(gold) == _normalise(pred):
        return True
    return sorted(tuple(sorted(r)) for r in _normalise(gold)) == sorted(tuple(sorted(r)) for r in _normalise(pred))


def _num(v: Any) -> float | None:
    if isinstance(v, bool) or v is None:
        return None
    if isinstance(v, (int, float, Decimal)):
        f = float(v)
        return None if f != f else f  # NaN coi như rỗng
    try:
        return float(str(v).strip())
    except ValueError:
        return None


def _decimals(v: Any) -> int:
    text = f"{v:.10f}".rstrip("0") if isinstance(v, float) else str(v)
    return len(text.split(".")[1]) if "." in text else 0


def _cell_eq(g: Any, p: Any) -> bool:
    """
    Một ô gold khớp một ô trả về: số so với sai số nửa đơn vị của chữ số thập phân cuối, theo bên ít chữ số hơn mà vẫn có
    phần thập phân (26.83 khớp 26.8333; 26.83 không khớp 27; 7232 khớp 7232.0). Ngày khớp ngày-giờ cùng ngày
    ("2024-04-01" ~ "2024-04-01 00:00:00"). Rỗng chỉ khớp rỗng.
    """
    def empty(v):
        return v is None or (isinstance(v, float) and v != v)
    if empty(g) or empty(p):
        return empty(g) and empty(p)
    gn, pn = _num(g), _num(p)
    if gn is not None and pn is not None:
        if gn == pn:
            return True
        places = [d for d in (_decimals(g), _decimals(p)) if d > 0]
        if not places:
            return False
        return abs(gn - pn) <= 0.5 * 10 ** -min(places) + 1e-9
    gs, ps = str(g).strip(), str(p).strip()
    if gs == ps:
        return True
    short, long_ = sorted((gs, ps), key=len)
    return len(short) == 10 and short[4:5] == "-" and long_.startswith(short) and long_[10:].strip(" T").startswith("00:00")


def _same_rows(gold: list[tuple], pred: list[tuple]) -> bool:
    """
    Chấm "ra đúng số" có khoan dung: mỗi cột của gold phải tìm được một cột riêng của kết quả khớp từng dòng (được thừa
    cột — ví dụ thêm mã ngành bên cạnh tên ngành, hay cột tỉ lệ khi chỉ hỏi số lượng — và được làm tròn khác); số dòng
    phải bằng nhau; không xét thứ tự dòng / cột. Gold chỉ một ô: đúng nếu giá trị đó có trong bất kỳ ô nào của kết quả
    (câu "tăng bao nhiêu" có thể trả về hai năm kèm cột chênh lệch).
    """
    if _strict_same(gold, pred):
        return True
    if len(gold) == 1 and len(gold[0]) == 1:
        return any(_cell_eq(gold[0][0], v) for r in pred for v in r)
    if len(gold) != len(pred) or not gold or not pred:
        return False
    ng, np_ = len(gold[0]), len(pred[0])
    if np_ < ng:
        return False
    # Ứng viên của cột gold j: cột pred k mà mọi giá trị của cột gold đều có trong cột k.
    cands = []
    for j in range(ng):
        col = [r[j] for r in gold]
        ks = [k for k in range(np_) if all(any(_cell_eq(g, r[k]) for r in pred) for g in col)]
        if not ks:
            return False
        cands.append(ks)
    for tries, combo in enumerate(product(*cands)):
        if tries >= 2000:
            break
        if len(set(combo)) < ng:
            continue
        left = list(pred)
        for g in gold:
            hit = next((i for i, r in enumerate(left) if all(_cell_eq(g[j], r[combo[j]]) for j in range(ng))), None)
            if hit is None:
                break
            left.pop(hit)
        else:
            return True
    return False


def _value_key(value: Any) -> Any:
    if isinstance(value, list):
        return tuple(sorted(str(v) for v in value))
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value)


def _check_values(expected: list, plan: dict | None) -> bool | None:
    if not expected:
        return None
    got = {(v["table"], v["column"], _value_key(v["value"])) for v in (plan or {}).get("values", [])}
    return all((t, c, _value_key(v)) in got for t, c, v in expected)


def _check_answer(must: list[str], answer: str) -> bool | None:
    """Mỗi mục có thể ghi nhiều cách nói, ngăn bằng "|": "đang học|đang theo học"."""
    if not must:
        return None
    text = f" {normalize(answer)} "
    return all(any(f" {normalize(alt)} " in text for alt in m.split("|")) for m in must)


async def run_case(app, case: dict, idx: int, mode: str, counter: TokenCounter) -> dict:
    settings.semantic_dictionary_enabled = MODES[mode]
    started = time.perf_counter()
    rec: dict[str, Any] = {"mode": mode, "error": None}
    try:
        final = await app.ainvoke(
            {"user_query": case["question"], "domain": "qldt", "session_id": f"bench-semantic-{mode}-{idx}", "history": []},
            config={"recursion_limit": 50, "callbacks": [counter]},
        )
        plan = final.get("semantic_plan") if mode == "new" else None
        rec.update(sql=" ".join((final.get("final_sql") or "").split()),
                   answer=(final.get("answer") or "").strip(),
                   plan=plan, error=final.get("executor_error"))
        pred = [tuple(r.values()) for r in final.get("query_result") or []]
        rec["rows"] = pred[:5]
        rec["intent"] = final.get("intent")
        if case.get("expect_unanswerable"):
            # Câu ngoài dữ liệu: đạt khi hệ thống nói không trả lời được / hỏi lại, hoặc không ra câu SQL nào.
            rec["số"] = rec["intent"] in ("unanswerable", "ambiguous") or not rec["sql"]
            rec["số chặt"] = rec["số"]
        elif case.get("gold_sql"):
            ok = strict = False
            for gold_sql in [case["gold_sql"], *(case.get("gold_sql_alt") or [])]:
                gold = await _run_sql("qldt", gold_sql)
                ran = not rec["error"] and bool(rec["sql"])
                strict = strict or (ran and _strict_same(gold, pred))
                ok = ok or (ran and _same_rows(gold, pred))
            rec["số"], rec["số chặt"] = ok, strict
        else:
            rec["số"] = rec["số chặt"] = None  # chỉ chấm qua câu trả lời
        if mode == "new" and not case.get("expect_unanswerable"):
            # chỉ tiêu: expect_metric = một tên hoặc danh sách tên đều chấp nhận; expect_metrics = phải có đủ (câu nhiều
            # chỉ tiêu). Phiếu nhiều chỉ tiêu ghi ở plan["metrics"], phiếu một chỉ tiêu ở plan["metric"].
            got = set((plan or {}).get("metrics") or ([(plan or {}).get("metric")] if (plan or {}).get("metric") else []))
            expect_metric, expect_all = case.get("expect_metric"), case.get("expect_metrics")
            if expect_all:
                rec["chỉ tiêu"] = set(expect_all) <= got
            elif expect_metric is None:
                rec["chỉ tiêu"] = None
            else:
                ok_names = set(expect_metric if isinstance(expect_metric, list) else [expect_metric])
                rec["chỉ tiêu"] = bool(ok_names & got)
            rec["giá trị"] = _check_values(case.get("expect_values") or [], plan)
        else:
            rec["chỉ tiêu"] = rec["giá trị"] = None
        rec["trả lời"] = _check_answer(case.get("answer_must_contain") or [], rec["answer"])
    except Exception as exc:
        rec.update(error=str(exc), **{"số": False, "số chặt": False, "chỉ tiêu": None, "giá trị": None, "trả lời": None})
    scored = [rec[k] for k in ("số", "chỉ tiêu", "giá trị", "trả lời") if rec.get(k) is not None]
    rec["đạt"] = bool(scored) and all(scored)
    rec["giây"] = round(time.perf_counter() - started, 1)
    return rec


def _mark(v: bool | None) -> str:
    return "  —  " if v is None else (" ✓  " if v else " ✗  ")


async def check_gold(cases: list[dict]) -> None:
    for i, c in enumerate(cases, 1):
        try:
            if not c.get("gold_sql"):
                print(f"[{i:>2}] —    (không có gold_sql: {c.get('expected', '')})")
                continue
            rows = await _run_sql("qldt", c["gold_sql"])
            for alt in c.get("gold_sql_alt") or []:
                await _run_sql("qldt", alt)
            print(f"[{i:>2}] OK   {str(rows[:3])[:70]:<70}  (ghi trong file: {c.get('expected', '')})")
        except Exception as exc:
            print(f"[{i:>2}] LỖI  {exc}")


async def main() -> None:
    parser = argparse.ArgumentParser(description="Benchmark luồng có từ điển nghiệp vụ")
    parser.add_argument("--file", default=str(DEFAULT_FILE), help="file câu hỏi (mặc định benchmark_qldt_semantic.json)")
    parser.add_argument("--mode", choices=["both", "new", "old"], default="both")
    parser.add_argument("--limit", type=int, default=None, help="chỉ chạy N câu đầu")
    parser.add_argument("--check-gold", action="store_true", help="chỉ chạy gold_sql, không gọi LLM")
    parser.add_argument("--out", default=None, help="ghi kết quả chi tiết ra file JSON")
    parser.add_argument("--vnd-rate", type=float, default=26000, help="tỉ giá đ/USD để quy đổi tiền")
    args = parser.parse_args()

    cases = json.loads(Path(args.file).read_text(encoding="utf-8"))[: args.limit]
    if args.check_gold:
        await check_gold(cases)
        return

    modes = ["new", "old"] if args.mode == "both" else [args.mode]
    app = build_graph()
    counters = {m: TokenCounter() for m in modes}
    print(f"Mô hình: router/schema/answer = {settings.openai_model} · sql_gen = {settings.sql_gen_model}")
    results: list[dict] = []
    print(f"{len(cases)} câu · chế độ: {', '.join(modes)}  (✓ đúng · ✗ sai · — không chấm)\n")
    print(f"{'#':>3} {'luồng':5}{'số':^5}{'ctiêu':^5}{'gtrị':^5}{'tlời':^5} {'ĐẠT':4} {'giây':>5}  câu hỏi")
    for i, case in enumerate(cases, 1):
        for mode in modes:
            rec = await run_case(app, case, i, mode, counters[mode])
            rec.update(idx=i, group=case.get("group", ""), question=case["question"], expected=case.get("expected", ""))
            results.append(rec)
            print(f"{i:>3} {mode:5}{_mark(rec['số'])}{_mark(rec['chỉ tiêu'])}{_mark(rec['giá trị'])}{_mark(rec['trả lời'])}"
                  f" {'ĐẠT ' if rec['đạt'] else 'SAI '} {rec['giây']:>5}  {case['question'][:60] if mode == modes[0] else ''}")
            if not rec["đạt"]:
                plan = rec.get("plan") or {}
                if plan:
                    print(f"{'':10}plan: chỉ tiêu={plan.get('metric')} · lọc={[(v['column'], v['value']) for v in plan.get('values', [])]}")
                print(f"{'':10}SQL : {(rec.get('sql') or rec.get('error') or '')[:170]}")
                print(f"{'':10}ra  : {str(rec.get('rows'))[:100]}  ·  đúng: {case.get('expected', '')}")
                print(f"{'':10}đáp : {(rec.get('answer') or '').replace(chr(10), ' ')[:170]}")

    # ── tổng kết ──────────────────────────────────────────────────────────────
    print(f"\n{'=' * 78}")
    for mode in modes:
        rows = [r for r in results if r["mode"] == mode]
        line = f"{'MỚI' if mode == 'new' else 'CŨ '}  ĐẠT {sum(r['đạt'] for r in rows)}/{len(rows)}"
        for k in ("số", "số chặt", "chỉ tiêu", "giá trị", "trả lời"):
            scored = [r[k] for r in rows if r.get(k) is not None]
            if scored:
                line += f"  ·  {k} {sum(scored)}/{len(scored)}"
        line += f"  ·  trung bình {sum(r['giây'] for r in rows) / len(rows):.1f}s/câu"
        print(line)
    for mode in modes:
        print(f"\nToken và tiền — luồng {'MỚI' if mode == 'new' else 'CŨ'}:\n{counters[mode].report(args.vnd_rate)}")
    print("\nTheo nhóm (số câu ĐẠT):")
    by_group: dict[str, dict[str, list]] = defaultdict(lambda: defaultdict(list))
    for r in results:
        by_group[r["group"]][r["mode"]].append(r["đạt"])
    for group, per_mode in by_group.items():
        print(f"  {group:<36}" + "  ".join(f"{'mới' if m == 'new' else 'cũ'} {sum(v)}/{len(v)}" for m, v in per_mode.items()))

    if args.out:
        Path(args.out).write_text(json.dumps(results, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
        print(f"\nĐã ghi kết quả chi tiết vào {args.out}")


if __name__ == "__main__":
    asyncio.run(main())
