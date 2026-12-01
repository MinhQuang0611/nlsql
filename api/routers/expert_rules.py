"""
API quy tắc có điều kiện (prefix /api/v1/expert-rules) cho trang Quy định nghiệp vụ của wren-ui.

Biểu thức của từng điều kiện luôn dựng lại ở server từ cột / phép so / giá trị (dq.build_condition,
đúng kiểu cột), không tin chữ client gửi. Luồng hỏi đáp đọc bảng này qua semantic/dictionary.py.
"""
from __future__ import annotations

import logging

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import select

from api.models.expert_rule import ExpertRule
from api.routers.data_dictionary import _bad_request, _catalog, _col_types, _need_column, _need_domain, _need_table
from api.schemas.expert_rule import ExpertRuleIn, ExpertRuleOut, RuleCondition, RuleTestIn, RuleTestOut
from db.connection import get_internal_db_context
from utils import dictionary_queries as dq

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/expert-rules", tags=["Expert rules"])


async def _prepare_conditions(domain: str, conditions: list[RuleCondition]) -> list[dict]:
    cat = await _catalog(domain)
    out = []
    for i, c in enumerate(conditions, 1):
        info = _need_table(cat, c.table)
        _need_column(info, c.table, c.column, f"Điều kiện {i}: cột")
        try:
            expr = dq.build_condition(domain, c.column, _col_types(info)[c.column], c.op, c.values)
        except dq.QueryError as exc:
            raise _bad_request(f"Điều kiện {i}: {exc}")
        out.append({**c.model_dump(), "expr": expr})
    return out


async def _get(db, rule_id: int) -> ExpertRule:
    rule = await db.get(ExpertRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy quy tắc này.")
    return rule


@router.get("", response_model=list[ExpertRuleOut])
async def list_rules(domain: str = Query("qldt")):
    _need_domain(domain)
    async with get_internal_db_context() as db:
        rows = (await db.execute(
            select(ExpertRule).where(ExpertRule.domain == domain).order_by(ExpertRule.id))).scalars().all()
    return rows


@router.post("", response_model=ExpertRuleOut)
async def create_rule(body: ExpertRuleIn, domain: str = Query("qldt")):
    _need_domain(domain)
    conditions = await _prepare_conditions(domain, body.conditions)
    async with get_internal_db_context() as db:
        dup = (await db.execute(select(ExpertRule).where(
            ExpertRule.domain == domain, ExpertRule.name == body.name))).scalar_one_or_none()
        if dup:
            raise _bad_request(f"Đã có quy tắc tên mã {body.name}.")
        rule = ExpertRule(domain=domain, **{**body.model_dump(), "conditions": conditions})
        db.add(rule)
        await db.commit()
        await db.refresh(rule)
    logger.info("[ExpertRules] tạo %s/%s bởi %s", domain, rule.name, body.updated_by)
    return rule


@router.put("/{rule_id}", response_model=ExpertRuleOut)
async def update_rule(rule_id: int, body: ExpertRuleIn):
    async with get_internal_db_context() as db:
        rule = await _get(db, rule_id)
        conditions = await _prepare_conditions(rule.domain, body.conditions)
        dup = (await db.execute(select(ExpertRule).where(
            ExpertRule.domain == rule.domain, ExpertRule.name == body.name, ExpertRule.id != rule_id))).scalar_one_or_none()
        if dup:
            raise _bad_request(f"Đã có quy tắc tên mã {body.name}.")
        for k, v in {**body.model_dump(), "conditions": conditions}.items():
            setattr(rule, k, v)
        await db.commit()
        await db.refresh(rule)
    logger.info("[ExpertRules] sửa %s/%s bởi %s", rule.domain, rule.name, body.updated_by)
    return rule


@router.delete("/{rule_id}")
async def delete_rule(rule_id: int):
    async with get_internal_db_context() as db:
        rule = await _get(db, rule_id)
        await db.delete(rule)
        await db.commit()
    return {"message": "Đã xoá quy tắc."}


@router.post("/test", response_model=RuleTestOut)
async def test_rule(body: RuleTestIn, domain: str = Query("qldt")):
    """Đếm số dòng thoả quy tắc. Chỉ đếm được khi mọi điều kiện cùng một bảng."""
    _need_domain(domain)
    tables = {c.table for c in body.conditions}
    if len(tables) > 1:
        raise _bad_request("Đếm thử chỉ làm được khi mọi điều kiện cùng một bảng.")
    conditions = await _prepare_conditions(domain, body.conditions)
    table = tables.pop()
    joiner = " AND " if body.combine == "AND" else " OR "
    expr = joiner.join(f"({c['expr']})" for c in conditions)
    try:
        count = await dq.count_where(domain, table, [expr])
        total = await dq.count_where(domain, table, [])
    except dq.QueryError as exc:
        raise _bad_request(str(exc))
    return RuleTestOut(table=table, expr=expr, count=count, total=total)
