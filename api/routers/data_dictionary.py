"""
API cho trang Semantic Layer (Data Dictionary) của wren-ui — wren-ui gọi qua rewrite /api/v1/*.

Chưa lưu thì trả bản điền sẵn từ danh mục Qdrant (cùng nguồn với node schema): tên tiếng Việt
trong Excel, kiểu cột, khoá ngoại khai trong Excel. ClickHouse không có khoá chính / khoá ngoại
nên cờ khoá và vai trò cột chỉ là đoán — gợi ý không bao giờ tự lưu, admin bấm Lưu mới có hiệu lực.
Riêng quan hệ có vòng đời duyệt riêng: Kiểm tra / Duyệt / Thu hồi ghi ngay, và chỉ duyệt được khi
kiểm chứng trên dữ liệu đạt (cột đích duy nhất, kiểu khớp).

Chưa có đăng nhập, như các trang quản trị khác; tầng truy vấn cũng chưa đọc dữ liệu này.
"""
import json
import logging
import re
import time
from datetime import datetime

from fastapi import APIRouter, HTTPException, Query
from sqlalchemy import delete, or_
from sqlalchemy.future import select

from api.models.data_dictionary import ColumnDictionary, DatasetDictionary, RelationshipContract
from api.schemas.data_dictionary import (
    ColumnDict, ColumnLite, DatasetDictIn, DatasetDictOut, FilterDef, GrainProfileRow, MetricDef,
    RelationshipActionIn, RelationshipItem, RelationshipsOut, RelationshipVerifyIn, TableListItem,
    TestFilterIn, TestFilterOut, TestMetricIn, TestMetricOut, ValuesOut,
)
from config import get_settings
from db.connection import get_internal_db_context
from utils import dictionary_queries as dq

logger = logging.getLogger(__name__)
settings = get_settings()

router = APIRouter(prefix="/dictionary", tags=["Data dictionary"])

_CACHE_TTL = 600
_cache: dict[str, tuple[float, dict]] = {}

# Cột thông tin cá nhân. `ten` chỉ tính khi bảng là bảng người (có CCCD / ngày sinh / điện thoại),
# để "Tên ngành" không bị đánh dấu nhầm.
_PII_ALWAYS = {
    "cccd", "noiCapCccd", "ngayCapCccd", "soDienThoai", "soDienThoai2", "soDienThoaiNguoiLienLac",
    "email", "email2", "soTaiKhoanNganHang", "tenNganHang", "chiNhanhNganHang", "soBaoHiemSinhVien",
    "hoKhauThuongTru", "soNhaTenDuongThuongTru", "soNhaTenDuongQueQuan", "ghiChuYTe",
    "thanhVienGiaDinh", "thongTinAnhChiEm", "thongTinCacCon", "anhDaiDienUrl", "faceRegImgUrl",
}
_PII_PERSON = {
    "ten", "firstName", "middleName", "lastName", "ngaySinh", "nguoiLienLac", "queQuan", "danToc",
    "tonGiao", "canNang", "chieuCao", "loaiKhuyetTat", "maLoaiKhuyetTat", "laDangVien",
    "ngayVaoDang", "ngayVaoDangChinhThuc",
}
_PERSON_MARKERS = {"cccd", "ngaySinh", "soDienThoai"}
_COLUMN_AGGS = ("SUM", "AVG", "MIN", "MAX")  # chỉ dùng được cho cột Đo lường đã khai phép gộp


def _bad_request(message: str) -> HTTPException:
    return HTTPException(status_code=400, detail=message)


def _iso(dt: datetime | None) -> str | None:
    return dt.isoformat() if dt else None


async def _catalog(domain: str) -> dict:
    """{bảng: {desc, row_count, columns, fks}} + tập (bảng, cột) là đích khoá ngoại của bảng khác."""
    now = time.monotonic()
    hit = _cache.get(domain)
    if hit and now - hit[0] < _CACHE_TTL:
        return hit[1]
    from agents.schema_agent import _catalog as qdrant_catalog  # import muộn: tránh dựng LLM client sớm

    tables: dict[str, dict] = {}
    for p in await qdrant_catalog(domain):
        try:
            schema = json.loads(p.get("schema_json") or "{}")
        except ValueError:
            schema = {}
        tables[p["table_name"]] = {
            "desc": p.get("table_desc", "") or schema.get("excel_table_desc", ""),
            "row_count": p.get("row_count", 0) or 0,
            "columns": schema.get("columns", []),
            "fks": {fk["column_name"]: fk for fk in schema.get("foreign_keys") or [] if fk.get("column_name")},
        }
    key_targets = {(fk["foreign_table"], fk["foreign_column"])
                   for t in tables.values() for fk in t["fks"].values()}
    data = {"tables": tables, "key_targets": key_targets}
    _cache[domain] = (now, data)
    return data


def _need_domain(domain: str) -> None:
    if domain not in settings.list_domains():
        raise HTTPException(status_code=404, detail=f"Domain không hợp lệ: {domain}")


def _need_table(cat: dict, table: str) -> dict:
    if table not in cat["tables"]:
        raise HTTPException(status_code=404, detail=f"Bảng {table} không có trong danh mục (Qdrant chưa index?).")
    return cat["tables"][table]


def _col_types(info: dict) -> dict[str, str]:
    return {c["name"]: c.get("type", "") for c in info["columns"]}


def _need_column(info: dict, table: str, column: str | None, what: str = "Cột") -> str:
    if not column or column not in _col_types(info):
        raise _bad_request(f"{what} {column} không có trong bảng {table}.")
    return column


# ───────────────────────── điền sẵn ─────────────────────────

def _is_flag(db_type: str) -> bool:
    """Cờ đúng/sai (laDoanVien, choPhepSua…): ClickHouse lưu bằng UInt8 — số nhưng không phải số đo."""
    t = db_type.lower()
    return "uint8" in t or "bool" in t


def _seed_column(table: str, col: dict, info: dict, key_targets: set, person_table: bool) -> ColumnDict:
    name, db_type = col["name"], col.get("type", "")
    vi = col.get("excel_vi_name") or ""
    fk = info["fks"].get(name)
    is_unique = (table, name) in key_targets
    is_pk = name == "ma"
    family = dq.type_family(db_type)
    temporal = family if family in ("date", "timestamp") else None
    if is_pk or fk or is_unique or name == "_id":
        role = "key"
    elif temporal:
        role = "time"
    elif _is_flag(db_type):
        role = "attribute"
    elif dq.is_numeric(db_type):
        role = "dimension" if name.startswith("nam") else "measure"
    elif name.startswith("ten") or vi.lower().startswith("tên"):
        role = "label"
    else:
        role = "attribute"
    return ColumnDict(
        column_name=name,
        display_name=vi or None,
        data_type=db_type,
        nullable=db_type.startswith("Nullable("),
        is_pk=is_pk,
        is_fk=bool(fk),
        is_unique=is_unique,
        referenced_table=fk["foreign_table"] if fk else None,
        referenced_column=fk["foreign_column"] if fk else None,
        temporal_kind=temporal,
        semantic_role=role,
        description=col.get("comment") or None,
        is_pii=name in _PII_ALWAYS or (person_table and name in _PII_PERSON),
        vi_name_excel=vi or None,
    )


def _seed_columns(table: str, info: dict, key_targets: set) -> list[ColumnDict]:
    names = {c["name"] for c in info["columns"]}
    person_table = bool(names & _PERSON_MARKERS)
    return [_seed_column(table, c, info, key_targets, person_table) for c in info["columns"]]


# ───────────────────────── điều kiện lọc, chỉ tiêu ─────────────────────────

def _filter_expr(domain: str, col_types: dict[str, str], f) -> str:
    """f: FilterDef hoặc TestFilterIn. Biểu thức luôn dựng lại ở server, không tin expr client gửi."""
    if f.mode == "raw":
        return dq.guard(f.expr or "")
    return dq.build_filter_expr(domain, col_types, [c.model_dump() for c in f.conditions])


def _check_metric_aggregation(m: MetricDef, columns: list[ColumnDict]) -> None:
    """Phép gộp phải nằm trong danh sách đã khai ở tab Cột — máy không phân biệt được "cộng nhiệt độ"."""
    if m.aggregation in ("COUNT_ROWS", "RAW", "DERIVED"):
        return
    col = next((c for c in columns if c.column_name == m.column), None)
    if col is None:
        raise _bad_request(f"Chỉ tiêu {m.name}: chưa chọn cột, hoặc cột {m.column} không có trong bảng.")
    allowed = list(col.aggregations)
    if m.aggregation in _COLUMN_AGGS:
        if col.semantic_role != "measure":
            raise _bad_request(f"Chỉ tiêu {m.name}: {m.aggregation} chỉ dùng cho cột Đo lường — cột {m.column} "
                               f"đang là \"{col.semantic_role or 'chưa chọn vai trò'}\".")
        if not allowed:
            raise _bad_request(f"Chỉ tiêu {m.name}: cột {m.column} chưa khai phép gộp cho phép ở tab Cột.")
    if col.semantic_role == "measure" and allowed and m.aggregation not in allowed:
        raise _bad_request(f"Chỉ tiêu {m.name}: cột {m.column} không cho phép {m.aggregation}. "
                           f"Phép gộp hợp lệ: {', '.join(allowed)}.")


def _prepare_filters(domain: str, col_types: dict[str, str], filters: list[FilterDef]) -> list[dict]:
    seen, out = set(), []
    for f in filters:
        if f.name in seen:
            raise _bad_request(f"Trùng tên điều kiện lọc: {f.name}")
        seen.add(f.name)
        try:
            expr = _filter_expr(domain, col_types, f)
        except dq.QueryError as exc:
            raise _bad_request(f"Điều kiện lọc {f.name}: {exc}")
        out.append({**f.model_dump(), "expr": expr})
    return out


def _prepare_metrics(domain: str, info: dict, table: str, metrics: list[MetricDef],
                     columns: list[ColumnDict], filter_names: set[str],
                     filter_exprs: dict[str, str] | None = None) -> list[dict]:
    seen, out = set(), []
    defs = {m.name: m.model_dump() for m in metrics}
    for m in metrics:
        if m.name in seen:
            raise _bad_request(f"Trùng tên chỉ tiêu: {m.name}")
        seen.add(m.name)
        if m.aggregation not in ("COUNT_ROWS", "RAW", "DERIVED"):
            _need_column(info, table, m.column, f"Chỉ tiêu {m.name}: cột")
        _check_metric_aggregation(m, columns)
        for fn in m.default_filters:
            if fn not in filter_names:
                raise _bad_request(f"Chỉ tiêu {m.name}: điều kiện lọc {fn} không có trong bảng này.")
        try:
            if m.aggregation == "DERIVED":  # mở {chỉ tiêu} ra SQL thật — mọi nơi dùng expr như chỉ tiêu thường
                expr = dq.build_derived_expr(domain, m.raw_expr, defs, filter_exprs or {}, (m.name,))
            else:
                expr = dq.build_metric_expr(domain, m.aggregation, m.column, m.raw_expr)
        except dq.QueryError as exc:
            raise _bad_request(f"Chỉ tiêu {m.name}: {exc}")
        out.append({**m.model_dump(), "expr": expr})
    return out


# ───────────────────────── bảng ─────────────────────────

@router.get("/{domain}/tables", response_model=list[TableListItem])
async def list_tables(domain: str):
    _need_domain(domain)
    cat = await _catalog(domain)
    async with get_internal_db_context() as db:
        rows = (await db.execute(
            select(DatasetDictionary.dataset_name, DatasetDictionary.display_name)
            .where(DatasetDictionary.domain == domain)
        )).all()
    saved = {r.dataset_name: r.display_name for r in rows}
    items = [TableListItem(
        dataset_name=name, excel_desc=info["desc"], display_name=saved.get(name),
        row_count=info["row_count"], n_columns=len(info["columns"]), saved=name in saved,
    ) for name, info in cat["tables"].items()]
    # Bảng đã khai lên đầu, rồi bảng nhiều dòng — bảng 0 dòng không trả lời được gì nên xuống cuối.
    return sorted(items, key=lambda x: (not x.saved, -x.row_count, x.dataset_name))


@router.get("/{domain}/tables/{table}", response_model=DatasetDictOut)
async def get_table(domain: str, table: str):
    _need_domain(domain)
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    seeded = _seed_columns(table, info, cat["key_targets"])
    vi_by_name = {c.column_name: c.vi_name_excel for c in seeded}

    async with get_internal_db_context() as db:
        ds = (await db.execute(select(DatasetDictionary).where(
            DatasetDictionary.domain == domain, DatasetDictionary.dataset_name == table))).scalar_one_or_none()
        if ds is None:
            return DatasetDictOut(domain=domain, dataset_name=table, display_name=info["desc"] or None,
                                  columns=seeded, saved=False, row_count=info["row_count"])
        cols = (await db.execute(select(ColumnDictionary).where(ColumnDictionary.dataset_id == ds.id)
                                 .order_by(ColumnDictionary.position))).scalars().all()

    saved_cols = [ColumnDict(
        column_name=c.column_name, display_name=c.display_name, data_type=c.data_type, nullable=c.nullable,
        default_value=c.default_value, is_pk=c.is_pk, is_fk=c.is_fk, is_unique=c.is_unique,
        referenced_table=c.referenced_table, referenced_column=c.referenced_column, unit=c.unit,
        format=c.format, business_term=c.business_term, temporal_kind=c.temporal_kind,
        semantic_role=c.semantic_role, aggregations=c.aggregations or [], synonyms=c.synonyms or [],
        description=c.description, is_pii=c.is_pii, is_enum=c.is_enum, sample_values=c.sample_values or [],
        value_aliases=c.value_aliases or {}, vi_name_excel=vi_by_name.get(c.column_name),
    ) for c in cols]
    # Cột mới xuất hiện trong DB sau lần lưu trước: thêm bản điền sẵn vào cuối để admin thấy.
    have = {c.column_name for c in saved_cols}
    saved_cols += [c for c in seeded if c.column_name not in have]
    return DatasetDictOut(
        domain=domain, dataset_name=table, display_name=ds.display_name, description=ds.description,
        grain=ds.grain, synonyms=ds.synonyms or [], business_group=ds.business_group, layer=ds.layer,
        dataset_type=ds.dataset_type, create_column=ds.create_column, time_column=ds.time_column,
        row_kind_column=ds.row_kind_column, period_table=ds.period_table, period_column=ds.period_column,
        period_kind=ds.period_kind, grains=ds.grains or [], filters=ds.filters or [],
        metrics=ds.metrics or [], columns=saved_cols, saved=True, row_count=info["row_count"],
        updated_by=ds.updated_by, updated_at=_iso(ds.updated_at),
    )


async def _check_period(domain: str, cat: dict, table: str, body: DatasetDictIn) -> None:
    """Cột kỳ / năm: có cột thì phải có loại; nằm ở bảng khác thì bảng đó phải nối được theo chiều nhiều → một."""
    if not body.period_column:
        body.period_table, body.period_kind = None, None
        return
    if not body.period_kind:
        raise _bad_request("Cột kỳ / năm: chọn loại (năm hoặc mã học kỳ).")
    ptable = body.period_table or table
    _need_column(_need_table(cat, ptable), ptable, body.period_column, "Cột kỳ / năm")
    if ptable == table:
        body.period_table = None
        return
    from semantic.compile import _join_tree
    from semantic.dictionary import load_dictionary
    d = await load_dictionary(domain)
    if d is None or table not in d.tables or ptable not in d.tables or _join_tree(d, table, {ptable}) is None:
        raise _bad_request(f"Cột kỳ / năm: {table} chưa nối được tới {ptable} theo quan hệ đã duyệt (nhiều → một).")


@router.put("/{domain}/tables/{table}", response_model=DatasetDictOut)
async def save_table(domain: str, table: str, body: DatasetDictIn):
    _need_domain(domain)
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    if body.domain != domain or body.dataset_name != table:
        raise _bad_request("Domain / tên bảng trong nội dung không khớp đường dẫn.")

    col_types = _col_types(info)
    names = [c.column_name for c in body.columns]
    if len(names) != len(set(names)):
        raise _bad_request("Có cột bị trùng tên.")
    for field, label in (("create_column", "Cột thời điểm tạo"), ("time_column", "Cột thời gian chính"),
                         ("row_kind_column", "Cột phân loại dòng")):
        val = getattr(body, field)
        if val and val not in names:
            raise _bad_request(f"{label}: cột {val} không có trong bảng.")
    for c in body.columns:
        if c.referenced_table:
            ref = cat["tables"].get(c.referenced_table)
            if ref is None:
                raise _bad_request(f"Cột {c.column_name}: bảng tham chiếu {c.referenced_table} không có.")
            if c.referenced_column and c.referenced_column not in {x["name"] for x in ref["columns"]}:
                raise _bad_request(f"Cột {c.column_name}: {c.referenced_table} không có cột {c.referenced_column}.")
        elif c.referenced_column:
            raise _bad_request(f"Cột {c.column_name}: chọn bảng tham chiếu trước khi chọn cột.")
    await _check_period(domain, cat, table, body)
    kinds = [g.row_kind_value for g in body.grains]
    if len(kinds) != len(set(kinds)):
        raise _bad_request("Grain: mỗi loại dòng chỉ khai một lần.")
    if body.row_kind_column is None and any(k is not None for k in kinds):
        raise _bad_request("Grain theo loại dòng cần chọn cột phân loại dòng trước.")

    filters = _prepare_filters(domain, col_types, body.filters)
    metrics = _prepare_metrics(domain, info, table, body.metrics, body.columns, {f["name"] for f in filters},
                               {f["name"]: f["expr"] for f in filters})

    async with get_internal_db_context() as db:
        ds = (await db.execute(select(DatasetDictionary).where(
            DatasetDictionary.domain == domain, DatasetDictionary.dataset_name == table))).scalar_one_or_none()
        if ds is None:
            ds = DatasetDictionary(domain=domain, dataset_name=table)
            db.add(ds)
        for field in ("display_name", "description", "grain", "synonyms", "business_group", "layer",
                      "dataset_type", "create_column", "time_column", "row_kind_column", "period_table",
                      "period_column", "period_kind", "updated_by"):
            setattr(ds, field, getattr(body, field))
        ds.grains = [g.model_dump() for g in body.grains]
        ds.filters = filters
        ds.metrics = metrics
        await db.flush()
        await db.execute(delete(ColumnDictionary).where(ColumnDictionary.dataset_id == ds.id))
        for pos, c in enumerate(body.columns):
            data = c.model_dump(exclude={"vi_name_excel"})
            if data["semantic_role"] != "measure":
                data["aggregations"] = []  # phép gộp chỉ có nghĩa với cột đo lường
            db.add(ColumnDictionary(dataset_id=ds.id, position=pos, **data))
        await db.commit()
    logger.info("[DataDictionary] lưu %s.%s (%d cột, %d điều kiện lọc, %d chỉ tiêu) bởi %s",
                domain, table, len(body.columns), len(filters), len(metrics), body.updated_by)
    # Bấm Lưu thì luồng hỏi đáp thấy bản mới ngay (không chờ hết hạn cache 2 phút) — sửa xong hỏi thử được liền.
    from semantic import dictionary as _sd
    _sd._cache.pop(domain, None)
    return await get_table(domain, table)


@router.get("/{domain}/tables/{table}/columns", response_model=list[ColumnLite])
async def list_columns(domain: str, table: str):
    """Danh sách cột gọn, cho ô chọn "Cột tham chiếu"."""
    _need_domain(domain)
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    return [ColumnLite(
        column_name=c["name"], display_name=c.get("excel_vi_name") or "", data_type=c.get("type", ""),
        is_key_candidate=(table, c["name"]) in cat["key_targets"] or c["name"] in ("ma", "_id"),
    ) for c in info["columns"]]


# ───────────────────────── chạy thử trên DB ─────────────────────────

_stats_cache: dict[tuple[str, str], tuple[float, dict]] = {}
_STATS_TTL = 600


@router.get("/{domain}/tables/{table}/column-stats")
async def column_stats(domain: str, table: str):
    """
    Số dòng có dữ liệu và số giá trị khác nhau của từng cột — để tab Cột ẩn cột trống / chỉ một giá trị. Chỉ đọc,
    một câu truy vấn cho cả bảng, giữ kết quả 10 phút.
    """
    _need_domain(domain)
    hit = _stats_cache.get((domain, table))
    if hit and time.monotonic() - hit[0] < _STATS_TTL:
        return hit[1]
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    names = []
    for n in _col_types(info):
        try:
            dq.ident(domain, n)
            names.append(n)
        except dq.QueryError:  # tên cột lạ (có dấu…) — bỏ riêng cột đó, không làm hỏng thống kê cả bảng
            logger.warning("[DataDictionary] bỏ cột %s.%s khỏi thống kê: tên không hợp lệ", table, n)
    if not names:
        return {"total": 0, "columns": {}}
    ch = dq.is_clickhouse(domain)
    parts = ["count(*)"]
    for n in names:
        c = dq.ident(domain, n)
        if ch:
            parts += [f"countIf({c} IS NOT NULL AND toString({c}) NOT IN ('', '[]'))", f"uniq({c})"]
        else:
            parts += [f"count(NULLIF(CAST({c} AS TEXT), ''))", f"count(DISTINCT {c})"]
    try:
        row = (await dq.run(domain, f"SELECT {', '.join(parts)} FROM {dq.ident(domain, table)}"))[0]
    except dq.QueryError as exc:
        raise _bad_request(str(exc))
    out = {"total": int(row[0]), "columns": {n: {"filled": int(row[1 + 2 * i]), "distinct": int(row[2 + 2 * i])}
                                              for i, n in enumerate(names)}}
    _stats_cache[(domain, table)] = (time.monotonic(), out)
    return out


@router.get("/{domain}/tables/{table}/values", response_model=ValuesOut)
async def column_values(domain: str, table: str, column: str, q: str | None = None,
                        label_column: str | None = None, limit: int = Query(50, ge=1, le=200)):
    """Giá trị phân biệt của một cột kèm số dòng; q tìm theo giá trị hoặc theo cột nhãn (vd tìm mã ngành theo tên)."""
    _need_domain(domain)
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    _need_column(info, table, column)
    if label_column:
        _need_column(info, table, label_column, "Cột nhãn")
    try:
        return await dq.distinct_values(domain, table, column, label_column, q, limit)
    except dq.QueryError as exc:
        raise _bad_request(str(exc))


@router.post("/{domain}/tables/{table}/test-filter", response_model=TestFilterOut)
async def test_filter(domain: str, table: str, body: TestFilterIn):
    _need_domain(domain)
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    try:
        expr = _filter_expr(domain, _col_types(info), body)
        count = await dq.count_where(domain, table, [expr])
        total = await dq.count_where(domain, table, [])
    except dq.QueryError as exc:
        raise _bad_request(str(exc))
    return TestFilterOut(expr=expr, count=count, total=total)


@router.post("/{domain}/tables/{table}/test-metric", response_model=TestMetricOut)
async def test_metric(domain: str, table: str, body: TestMetricIn):
    _need_domain(domain)
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    col_types = _col_types(info)
    m = body.metric
    if m.aggregation not in ("COUNT_ROWS", "RAW", "DERIVED"):
        _need_column(info, table, m.column)
    _check_metric_aggregation(m, body.columns or _seed_columns(table, info, cat["key_targets"]))
    by_name = {f.name: f for f in body.filters}
    try:
        if m.aggregation == "DERIVED":
            defs = {x.name: x.model_dump() for x in body.metrics}
            defs[m.name] = m.model_dump()
            fexprs = {f.name: _filter_expr(domain, col_types, f) for f in body.filters}
            expr = dq.build_derived_expr(domain, m.raw_expr, defs, fexprs, (m.name,))
        else:
            expr = dq.build_metric_expr(domain, m.aggregation, m.column, m.raw_expr)
        filter_exprs = []
        for fn in m.default_filters:
            if fn not in by_name:
                raise dq.QueryError(f"Điều kiện lọc {fn} không có trong bảng này.")
            filter_exprs.append(_filter_expr(domain, col_types, by_name[fn]))
        value = await dq.eval_metric(domain, table, expr, filter_exprs)
    except dq.QueryError as exc:
        raise _bad_request(str(exc))
    return TestMetricOut(expr=expr, filter_exprs=filter_exprs, value=value)


@router.get("/{domain}/tables/{table}/grain-profile", response_model=list[GrainProfileRow])
async def grain_profile(domain: str, table: str, time_column: str, row_kind_column: str | None = None):
    _need_domain(domain)
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    types = _col_types(info)
    _need_column(info, table, time_column, "Cột thời gian")
    if row_kind_column:
        _need_column(info, table, row_kind_column, "Cột phân loại dòng")
    try:
        return await dq.grain_profile(domain, table, time_column, types[time_column], row_kind_column)
    except dq.QueryError as exc:
        raise _bad_request(str(exc))


# ───────────────────────── quan hệ ─────────────────────────

def _naming_target(cat: dict, table: str, column: str) -> tuple[str, str] | None:
    """Đoán theo cách đặt tên của qldt: maNganh → Nganh.ma, dotNhapHocId → DotNhapHoc._id."""
    base = re.sub(r"\d+$", "", column)
    m = re.match(r"^ma([A-Z]\w*)$", base)
    if m and m.group(1) in cat["tables"] and m.group(1) != table:
        if "ma" in _col_types(cat["tables"][m.group(1)]):
            return m.group(1), "ma"
    m = re.match(r"^([a-z]\w*)Id$", base)
    if m:
        target = m.group(1)[0].upper() + m.group(1)[1:]
        if target in cat["tables"] and target != table and "_id" in _col_types(cat["tables"][target]):
            return target, "_id"
    return None


def _item(key: tuple, group: str, source: str, contract: RelationshipContract | None) -> RelationshipItem:
    ft, fc, tt, tc = key
    if contract is None:
        return RelationshipItem(from_table=ft, from_column=fc, to_table=tt, to_column=tc,
                                group=group, source=source, status="unverified")
    return RelationshipItem(
        id=contract.id, from_table=ft, from_column=fc, to_table=tt, to_column=tc, group=group,
        source=contract.source, status=contract.status, cardinality=contract.cardinality,
        verification=contract.verification, verified_at=_iso(contract.verified_at),
        approver=contract.approver, approved_at=_iso(contract.approved_at),
        revoker=contract.revoker, revoked_at=_iso(contract.revoked_at),
    )


@router.get("/{domain}/tables/{table}/relationships", response_model=RelationshipsOut)
async def table_relationships(domain: str, table: str):
    """Ba nhóm: đi ra (khoá ngoại Excel, khai ở tab Cột, đã kiểm), gợi ý theo tên, đi vào (quản lý ở bảng kia)."""
    _need_domain(domain)
    cat = await _catalog(domain)
    info = _need_table(cat, table)
    async with get_internal_db_context() as db:
        contracts = (await db.execute(select(RelationshipContract).where(
            RelationshipContract.domain == domain,
            or_(RelationshipContract.from_table == table, RelationshipContract.to_table == table),
        ))).scalars().all()
        declared = (await db.execute(
            select(ColumnDictionary.column_name, ColumnDictionary.referenced_table, ColumnDictionary.referenced_column)
            .join(DatasetDictionary, DatasetDictionary.id == ColumnDictionary.dataset_id)
            .where(DatasetDictionary.domain == domain, DatasetDictionary.dataset_name == table,
                   ColumnDictionary.referenced_table.isnot(None), ColumnDictionary.referenced_column.isnot(None))
        )).all()
    stored = {(c.from_table, c.from_column, c.to_table, c.to_column): c for c in contracts}

    out, seen = RelationshipsOut(), set()

    def add(bucket: list, key: tuple, group: str, source: str) -> None:
        if key in seen:
            return
        seen.add(key)
        bucket.append(_item(key, group, source, stored.get(key)))

    for col, fk in info["fks"].items():
        add(out.outgoing, (table, col, fk["foreign_table"], fk["foreign_column"]), "outgoing", "database")
    for col, rt, rc in declared:
        add(out.outgoing, (table, col, rt, rc), "outgoing", "dictionary")
    for key, c in stored.items():
        if key[0] == table:
            add(out.outgoing, key, "outgoing", c.source)
    fk_cols = {k[1] for k in seen}
    for col in _col_types(info):
        if col in fk_cols:
            continue
        target = _naming_target(cat, table, col)
        if target:
            add(out.suggestions, (table, col, *target), "suggestion", "naming")
    for other, oinfo in cat["tables"].items():
        if other == table:
            continue
        for col, fk in oinfo["fks"].items():
            if fk["foreign_table"] == table:
                add(out.incoming, (other, col, table, fk["foreign_column"]), "incoming", "database")
    for key, c in stored.items():
        if key[2] == table:
            add(out.incoming, key, "incoming", c.source)
    out.incoming = out.incoming[:200]
    return out


@router.get("/{domain}/calendar")
async def dictionary_calendar(domain: str):
    """
    Lịch học kỳ cho phần xem trước ở tab Thời gian và grain: "bây giờ" là kỳ nào (theo ngày thật, như Looker / Cube),
    kỳ trước, các kỳ của năm học này / năm trước, và dữ liệu có đến kỳ nào. Đọc bằng đúng semantic.timeframe.load_calendar
    mà luồng hỏi đáp dùng, nên xem trước khớp cách chatbot hiểu.
    """
    _need_domain(domain)
    from semantic.timeframe import load_calendar, local_now

    cal = await load_calendar(domain)
    if cal is None or cal.current is None:
        return {"current": None}
    cur, prev = cal.current, cal.previous_main(cal.current)
    term = lambda t: {"code": t.code, "year": t.year, "label": t.label, "main": t.main,
                      "in_data": t.in_data} if t else None
    return {
        "today": f"{local_now():%d/%m/%Y}",
        "current": term(cur),
        "previous": term(prev),
        "data_current": term(cal.data_current),
        "from_flag": cal.from_flag,
        "this_year": [t.code for t in cal.terms if t.year == cur.year],
        "last_year": [t.code for t in cal.terms if t.year == cur.year - 1],
    }


@router.get("/{domain}/graph")
async def dictionary_graph(domain: str):
    """
    Dữ liệu cho tab Sơ đồ: bảng đã khai, quan hệ (đã duyệt + ứng viên giữa các bảng đã khai), và "view" của từng bảng —
    các bảng nối được theo chiều nhiều → một, tính bằng đúng hàm nhánh B / luồng view dùng (semantic.compile._join_tree),
    nên sơ đồ khớp cách hệ thống thật sự nối bảng. `level`: bảng sự kiện cao, danh mục thấp (độ dài chuỗi mũi tên).
    """
    _need_domain(domain)
    from semantic import dictionary as _sd
    from semantic.compile import _join_tree

    d = await _sd.load_dictionary(domain)
    if d is None:
        return {"nodes": [], "edges": [], "views": {}}
    async with get_internal_db_context() as db:
        contracts = (await db.execute(select(RelationshipContract).where(
            RelationshipContract.domain == domain, RelationshipContract.status.in_(("approved", "candidate"))
        ).order_by(RelationshipContract.id))).scalars().all()
    names = set(d.tables)
    edges = [{"id": c.id, "from_table": c.from_table, "from_column": c.from_column, "to_table": c.to_table,
              "to_column": c.to_column, "status": c.status, "cardinality": c.cardinality, "source": c.source,
              "reason": _fail_reason(c.verification) if c.status != "approved" else None}
             for c in contracts if c.from_table in names and c.to_table in names]
    for e in edges:
        # Kiểm trên dữ liệu đạt chưa chắc nên duyệt: hai bảng đã nối được qua quan hệ đã duyệt thì thêm đường thứ hai làm
        # code có thể đi nhầm đường (SinhVien.maChuyenNganh → Nganh.ma: "ngành CNTT" bị lọc theo chuyên ngành).
        if e["status"] == "approved":
            e["warning"] = None
        elif e["from_table"] == e["to_table"]:
            e["warning"] = "Bảng tự nối chính nó."
        elif _join_tree(d, e["from_table"], {e["to_table"]}) is not None:
            e["warning"] = (f"{e['from_table']} đã nối được tới {e['to_table']} qua quan hệ đã duyệt — duyệt thêm sẽ tạo "
                            "đường nối thứ hai, code có thể đi nhầm đường.")
        else:
            e["warning"] = None

    out_edges: dict[str, set[str]] = {}
    for r in d.relationships:
        out_edges.setdefault(r.from_table, set()).add(r.to_table)
    height: dict[str, int] = {}

    def level(t: str, seen: frozenset = frozenset()) -> int:
        if t in height:
            return height[t]
        nxt = [x for x in out_edges.get(t, ()) if x not in seen and x != t]
        height[t] = 1 + max((level(x, seen | {t}) for x in nxt), default=-1)
        return height[t]

    subject_of = {t: s["label"] for s in d.subjects for t in s["base_tables"]}
    nodes = [{"name": t.name, "label": t.display_name or t.name, "level": level(t.name),
              "metrics": [{"name": m["name"], "label": m.get("label") or m["name"]} for m in t.metrics],
              "subject": subject_of.get(t.name),
              "period": f'{t.period["table"]}.{t.period["column"]}' if t.period else None}
             for t in d.tables.values()]
    views = {t: [x for x in d.tables if x != t and _join_tree(d, t, {x}) is not None] for t in d.tables}
    return {"nodes": nodes, "edges": edges, "views": views}


@router.post("/{domain}/relationships/verify", response_model=RelationshipItem)
async def verify_relationship(domain: str, body: RelationshipVerifyIn):
    _need_domain(domain)
    cat = await _catalog(domain)
    finfo, tinfo = _need_table(cat, body.from_table), _need_table(cat, body.to_table)
    _need_column(finfo, body.from_table, body.from_column)
    _need_column(tinfo, body.to_table, body.to_column)
    try:
        v = await dq.verify_relationship(domain, body.from_table, body.from_column,
                                         _col_types(finfo)[body.from_column], body.to_table,
                                         body.to_column, _col_types(tinfo)[body.to_column])
    except dq.QueryError as exc:
        raise _bad_request(f"Không kiểm chứng được: {exc}")
    now = datetime.utcnow()
    async with get_internal_db_context() as db:
        c = (await db.execute(select(RelationshipContract).where(
            RelationshipContract.domain == domain, RelationshipContract.from_table == body.from_table,
            RelationshipContract.from_column == body.from_column, RelationshipContract.to_table == body.to_table,
            RelationshipContract.to_column == body.to_column))).scalar_one_or_none()
        if c is None:
            c = RelationshipContract(domain=domain, from_table=body.from_table, from_column=body.from_column,
                                     to_table=body.to_table, to_column=body.to_column, source=body.source,
                                     status="candidate")
            db.add(c)
        c.verification, c.verified_at, c.cardinality = v, now, v["cardinality"]
        if c.status == "approved" and not v["passed"]:
            c.status = "candidate"  # dữ liệu đổi khiến kiểm chứng không còn đạt: hạ về chờ duyệt
        await db.commit()
        await db.refresh(c)
    logger.info("[DataDictionary] kiểm chứng %s.%s → %s.%s: %s (bởi %s)", body.from_table, body.from_column,
                body.to_table, body.to_column, "đạt" if v["passed"] else "không đạt", body.actor)
    return _item((c.from_table, c.from_column, c.to_table, c.to_column), "outgoing", c.source, c)


def _fail_reason(v: dict | None) -> str | None:
    if not v:
        return "Chưa kiểm chứng trên dữ liệu."
    if v.get("error"):
        return f"Lỗi khi kiểm chứng: {v['error']}"
    if not v.get("types_match"):
        return f"Kiểu dữ liệu hai đầu không khớp ({v.get('from_type')} và {v.get('to_type')})."
    if not v.get("target_unique"):
        return (f"Cột đích không duy nhất ({v.get('target_rows')} dòng, {v.get('target_distinct')} giá trị khác nhau): "
                f"JOIN sẽ nhân dòng, mọi phép tổng hợp sai.")
    return None


async def _get_contract(db, domain: str, rel_id: int) -> RelationshipContract:
    c = (await db.execute(select(RelationshipContract).where(
        RelationshipContract.id == rel_id, RelationshipContract.domain == domain))).scalar_one_or_none()
    if c is None:
        raise HTTPException(status_code=404, detail="Không tìm thấy quan hệ này.")
    return c


@router.post("/{domain}/relationships/{rel_id}/approve", response_model=RelationshipItem)
async def approve_relationship(domain: str, rel_id: int, body: RelationshipActionIn):
    _need_domain(domain)
    async with get_internal_db_context() as db:
        c = await _get_contract(db, domain, rel_id)
        reason = _fail_reason(c.verification)
        if reason:
            raise _bad_request(f"Chưa duyệt được: {reason}")
        c.status, c.approver, c.approved_at = "approved", body.actor, datetime.utcnow()
        c.revoker, c.revoked_at = None, None
        await db.commit()
        await db.refresh(c)
    logger.info("[DataDictionary] duyệt quan hệ #%s bởi %s", rel_id, body.actor)
    return _item((c.from_table, c.from_column, c.to_table, c.to_column), "outgoing", c.source, c)


@router.post("/{domain}/relationships/{rel_id}/revoke", response_model=RelationshipItem)
async def revoke_relationship(domain: str, rel_id: int, body: RelationshipActionIn):
    _need_domain(domain)
    async with get_internal_db_context() as db:
        c = await _get_contract(db, domain, rel_id)
        c.status, c.revoker, c.revoked_at = "revoked", body.actor, datetime.utcnow()
        await db.commit()
        await db.refresh(c)
    logger.info("[DataDictionary] thu hồi quan hệ #%s bởi %s", rel_id, body.actor)
    return _item((c.from_table, c.from_column, c.to_table, c.to_column), "outgoing", c.source, c)


# ───────────────────────── khám phá dữ liệu (Explore kiểu Looker) ─────────────────────────

@router.get("/{domain}/explore/{root}/fields")
async def explore_fields(domain: str, root: str):
    """Trường của một view: bảng gốc + bảng nối được theo chiều nhiều → một; đo lường là chỉ tiêu của bảng gốc."""
    _need_domain(domain)
    from semantic import dictionary as _sd
    from semantic import explore as _ex

    d = await _sd.load_dictionary(domain)
    if d is None:
        raise _bad_request("Chưa khai bảng nào ở trang Semantic Layer.")
    try:
        return _ex.fields(d, root)
    except _ex.ExploreError as exc:
        raise _bad_request(str(exc))


@router.get("/{domain}/explore-views")
async def explore_views(domain: str):
    """Các chủ đề (view) để chọn ở thanh trên trang Khám phá — như danh sách explore của Looker."""
    _need_domain(domain)
    from semantic import dictionary as _sd
    from semantic.views import views as list_views

    d = await _sd.load_dictionary(domain)
    if d is None:
        return []
    return [{"name": v.name, "label": v.label, "description": v.description, "base_tables": v.base_tables,
             "dimensions": len(v.dimensions), "measures": len(v.measures)} for v in list_views(d) if v.dimensions]


@router.get("/{domain}/explore/views/{name}/fields")
async def explore_view_fields(domain: str, name: str):
    """Trường của một chủ đề: chỉ thành phần chủ đề đưa ra; kèm bảng nào nối được với chỉ tiêu của bảng nào."""
    _need_domain(domain)
    from semantic import dictionary as _sd
    from semantic import explore as _ex

    d = await _sd.load_dictionary(domain)
    if d is None:
        raise _bad_request("Chưa khai bảng nào ở trang Semantic Layer.")
    try:
        return _ex.view_fields(d, name)
    except _ex.ExploreError as exc:
        raise _bad_request(str(exc))


@router.post("/{domain}/explore/drill")
async def explore_drill(domain: str, body: dict):
    """Danh sách các dòng tạo nên một con số (bấm vào ô đo lường ở trang Khám phá)."""
    _need_domain(domain)
    from semantic import dictionary as _sd
    from semantic import explore as _ex

    d = await _sd.load_dictionary(domain)
    if d is None:
        raise _bad_request("Chưa khai bảng nào ở trang Semantic Layer.")
    try:
        return await _ex.drill(d, domain, body)
    except _ex.ExploreError as exc:
        raise _bad_request(str(exc))


@router.post("/{domain}/explore")
async def explore_run(domain: str, body: dict):
    """Chạy truy vấn khám phá (chỉ đọc, có giới hạn dòng và thời gian); cột đánh dấu thông tin cá nhân bị che."""
    _need_domain(domain)
    from semantic import dictionary as _sd
    from semantic import explore as _ex

    d = await _sd.load_dictionary(domain)
    if d is None:
        raise _bad_request("Chưa khai bảng nào ở trang Semantic Layer.")
    try:
        return await _ex.run(d, domain, body)
    except _ex.ExploreError as exc:
        raise _bad_request(str(exc))


# ───────────────────────── xem dữ liệu của bảng (tab "Dữ liệu" trang Semantic Layer) ─────────────────────────

@router.get("/{domain}/tables/{table}/preview")
async def table_preview(domain: str, table: str, limit: int = Query(50, ge=1, le=500),
                        offset: int = Query(0, ge=0, le=1_000_000), sort: str | None = None, desc: bool = False):
    """Các dòng đầu của bảng thật (chỉ đọc, có giới hạn dòng + thời gian); cột đánh dấu thông tin cá nhân bị che."""
    from semantic.explore import _mask

    t = await get_table(domain, table)  # đã kiểm tra domain / bảng; có cờ is_pii kể cả bảng chưa khai

    def _valid(n: str) -> bool:
        try:
            dq.ident(domain, n)
            return True
        except dq.QueryError:  # tên cột lạ (có dấu…) — bỏ riêng cột đó, không làm hỏng xem trước cả bảng
            return False

    cols = [c for c in t.columns if _valid(c.column_name)]
    names = [c.column_name for c in cols]
    if not names:
        return {"columns": [], "rows": [], "total": 0, "offset": offset, "limit": limit}
    pii = {i for i, c in enumerate(cols) if c.is_pii}
    order = f" ORDER BY {dq.ident(domain, sort)} {'DESC' if desc else 'ASC'}" if sort in names else ""
    sql = (f"SELECT {', '.join(dq.ident(domain, n) for n in names)} FROM {dq.ident(domain, table)}"
           f"{order} LIMIT {int(limit)} OFFSET {int(offset)}")
    try:
        rows = await dq.run(domain, sql)
    except dq.QueryError as exc:
        raise _bad_request(str(exc))
    out = []
    for r in rows:
        row = [dq.jsonable(v) for v in r]
        for i in pii:
            row[i] = _mask(row[i])
        out.append(row)
    return {"columns": names, "rows": out, "total": t.row_count or 0, "offset": offset, "limit": limit,
            "sort": sort if sort in names else None, "desc": desc}


# ───────────────────────── danh mục dữ liệu (Semantic Catalog kiểu Cube) ─────────────────────────

_usage_cache: dict[str, tuple[float, dict[str, int]]] = {}


async def _metric_usage(names: list[str]) -> dict[str, int]:
    """Số câu trả lời trong log chat (bảng messages) có cột kết quả mang đúng tên mã chỉ tiêu — nhánh B đặt bí danh
    cột bằng tên chỉ tiêu (`so_sinh_vien`). Chỉ đếm, không đọc câu hỏi. Giữ 60 giây."""
    hit = _usage_cache.get("all")
    if hit and time.monotonic() - hit[0] < 60:
        return hit[1]
    from sqlalchemy import text as _text

    out: dict[str, int] = {}
    try:
        async with get_internal_db_context() as db:
            rows = (await db.execute(_text(
                "SELECT sql_query FROM messages WHERE role = 'assistant' AND sql_query IS NOT NULL"))).all()
        sqls = [r[0] or "" for r in rows]
        for n in names:
            needle = f"`{n}`"
            out[n] = sum(1 for s in sqls if needle in s)
    except Exception as exc:  # log chat không có / khác cấu trúc: danh mục vẫn hiện, chỉ thiếu số câu hỏi
        logger.info("[Catalog] không đếm được câu hỏi đã dùng: %s", exc)
    _usage_cache["all"] = (time.monotonic(), out)
    return out


@router.get("/{domain}/catalog")
async def catalog(domain: str):
    """
    Danh mục tài sản dữ liệu + dòng dõi, như Semantic Catalog của Cube:
      source (bảng trong CSDL) → cube (bảng đã khai) → metric (chỉ tiêu) → view (chủ đề); cube → rule (quy tắc có điều kiện).
    Cạnh là [từ, tới]. View của một chỉ tiêu (bảng nối được nhiều → một) trả kèm trong "reach".
    """
    _need_domain(domain)
    from semantic import dictionary as _sd
    from semantic.explore import reachable

    tables = await list_tables(domain)
    d = await _sd.load_dictionary(domain)
    async with get_internal_db_context() as db:
        meta = {r.dataset_name: r for r in (await db.execute(
            select(DatasetDictionary.dataset_name, DatasetDictionary.updated_at, DatasetDictionary.updated_by,
                   DatasetDictionary.dataset_type)
            .where(DatasetDictionary.domain == domain))).all()}

    def iso(v):
        return v.isoformat() if v else None

    assets: list[dict] = []
    edges: list[list[str]] = []
    for t in tables:
        assets.append({"id": f"source:{t.dataset_name}", "type": "source", "name": t.dataset_name,
                       "label": t.dataset_name, "description": t.excel_desc or None, "rows": t.row_count,
                       "columns": t.n_columns, "modeled": t.saved})
    if d is not None:
        metric_names = [m["name"] for dt in d.tables.values() for m in dt.metrics or []]
        usage = await _metric_usage(metric_names)
        for name, dt in d.tables.items():
            m = meta.get(name)
            cid = f"cube:{name}"
            parent = reachable(d, name)
            assets.append({"id": cid, "type": "cube", "name": name, "label": dt.display_name or name,
                           "description": dt.description, "updated_at": iso(m.updated_at if m else None),
                           "updated_by": m.updated_by if m else None, "dataset_type": m.dataset_type if m else None,
                           "columns": [{"name": c.name, "label": c.display_name, "data_type": c.data_type,
                                        "role": c.semantic_role, "description": c.description, "pii": c.is_pii}
                                       for c in dt.columns],
                           "filters": [{"name": f["name"], "label": f.get("description") or f["name"],
                                        "expr": f.get("expr") or ""} for f in dt.filters or []],
                           "reach": [{"table": t, "via": [p[0], p[1], p[2]]} for t, p in parent.items() if p]})
            edges.append([f"source:{name}", cid])
            for mt in dt.metrics or []:
                mid = f"metric:{name}.{mt['name']}"
                assets.append({"id": mid, "type": "metric", "name": mt["name"], "label": mt.get("label") or mt["name"],
                               "description": mt.get("description") or None, "table": name,
                               "expr": mt.get("expr") or "", "aggregation": mt.get("aggregation"),
                               "formula": mt.get("raw_expr") if mt.get("aggregation") == "DERIVED" else None,
                               "default_filters": [next((f.get("description") or f["name"] for f in dt.filters or []
                                                         if f.get("name") == n), n) for n in mt.get("default_filters") or []],
                               "synonyms": mt.get("synonyms") or [], "answer_note": mt.get("answer_note"),
                               "updated_at": iso(m.updated_at if m else None), "usage": usage.get(mt["name"], 0)})
                edges.append([cid, mid])
                if mt.get("aggregation") == "DERIVED":  # dòng dõi: chỉ tiêu thành phần → chỉ tiêu dẫn xuất
                    for ref in dq.derived_refs(mt.get("raw_expr")):
                        edges.append([f"metric:{name}.{ref}", mid])
        for s in d.subjects:
            vid = f"view:{s['name']}"
            assets.append({"id": vid, "type": "view", "name": s["name"], "label": s["label"],
                           "description": s.get("description"), "base_tables": s.get("base_tables") or [],
                           "tables": s.get("tables") or [],
                           "default_filters": [f"{x['table']}.{x['filter']}" for x in s.get("default_filters") or []],
                           "release_words": s.get("release_words") or [], "exempt_metrics": s.get("exempt_metrics") or []})
            for t in (s.get("base_tables") or []) + (s.get("tables") or []):
                if t in d.tables:
                    edges.append([f"cube:{t}", vid])
            for t in s.get("base_tables") or []:
                for mt in (d.tables[t].metrics if t in d.tables else []) or []:
                    edges.append([f"metric:{t}.{mt['name']}", vid])
        for r in d.rules:
            rid = f"rule:{r['name']}"
            assets.append({"id": rid, "type": "rule", "name": r["name"], "label": r.get("label") or r["name"],
                           "description": r.get("description"), "outcome": r.get("outcome_true"),
                           "conditions": [f"{c['table']}.{c.get('expr') or c['column']}" for c in r.get("conditions") or []]})
            for t in {c["table"] for c in r.get("conditions") or []}:
                edges.append([f"cube:{t}", rid])
    return {"assets": assets, "edges": edges}


# ───────────────────────── kiểm tra toàn mô hình (như LookML Validator) ─────────────────────────

@router.get("/{domain}/validate")
async def validate_model(domain: str):
    """
    Rà toàn bộ mô hình đã khai, trả danh sách vấn đề theo mức:
      error   — chatbot tính sai / không chạy được (tham chiếu tới thứ đã xoá, thiếu công thức…);
      warning — dễ hiểu nhầm (hai chỉ tiêu trùng cách gọi, bảng thiếu mô tả, quan hệ chờ duyệt, bảng ngoài chủ đề);
      info    — nên bổ sung (chỉ tiêu chưa có cách gọi, cột danh sách cố định chưa khai cách gọi giá trị…).
    Mỗi vấn đề có "target" {table, tab, item} để giao diện mở đúng chỗ sửa. Chỉ đọc, không truy vấn dữ liệu thật.
    """
    _need_domain(domain)
    from semantic import dictionary as _sd

    d = await _sd.load_dictionary(domain)
    issues: list[dict] = []

    def add(level: str, code: str, message: str, table: str | None = None, tab: str | None = None,
            item: str | None = None, hint: str | None = None):
        issues.append({"level": level, "code": code, "message": message, "hint": hint,
                       "target": {"table": table, "tab": tab, "item": item}})

    if d is None:
        return {"issues": [], "summary": {"error": 0, "warning": 0, "info": 0}, "tables": 0}

    synonym_owner: dict[str, list[tuple[str, str]]] = {}
    for name, t in d.tables.items():
        cols = {c.name: c for c in t.columns}
        filters = {f.get("name"): f for f in t.filters or []}
        # bảng
        desc = (t.description or "").strip()
        if not desc:
            add("warning", "table_no_description", f"Bảng {t.display_name or name} chưa có mô tả — chatbot khó biết khi nào dùng.",
                name, "general")
        elif len(desc) < 60:
            add("info", "table_short_description", f"Mô tả bảng {t.display_name or name} còn ngắn ({len(desc)} ký tự).",
                name, "general", hint="Nên từ 60 ký tự: bảng chứa gì, khác bảng gần giống ở đâu.")
        if t.time_column and t.time_column not in cols:
            add("error", "time_column_missing", f"Cột thời gian chính {t.time_column} không còn trong bảng {name}.", name, "time")
        # điều kiện lọc
        for fname, f in filters.items():
            if (f.get("mode") or "builder") == "raw":
                if not (f.get("expr") or "").strip():
                    add("error", "filter_empty", f"Điều kiện lọc {fname} (tự viết) chưa có SQL.", name, "filters", fname)
                continue
            conds = [c for c in f.get("conditions") or [] if c.get("column")]
            if not conds:
                add("error", "filter_empty", f"Điều kiện lọc {fname} chưa có điều kiện nào.", name, "filters", fname)
            for c in conds:
                if c["column"] not in cols:
                    add("error", "filter_column_missing", f"Điều kiện lọc {fname} dùng cột {c['column']} không còn trong bảng.",
                        name, "filters", fname)
        # chỉ tiêu
        for m in t.metrics or []:
            mname = m.get("name")
            label = m.get("label") or mname
            if not m.get("expr"):
                add("error", "metric_no_formula", f"Chỉ tiêu {label} chưa có công thức hợp lệ.", name, "metrics", mname)
            for fn in m.get("default_filters") or []:
                if fn not in filters:
                    add("error", "metric_filter_missing", f"Chỉ tiêu {label} luôn lọc theo {fn} — điều kiện này đã bị xoá.",
                        name, "metrics", mname, "Bỏ điều kiện khỏi chỉ tiêu, hoặc tạo lại điều kiện lọc cùng tên mã.")
            col = m.get("column")
            if col and col not in cols:
                add("error", "metric_column_missing", f"Chỉ tiêu {label} tính trên cột {col} không còn trong bảng.", name, "metrics", mname)
            if not (m.get("description") or "").strip():
                add("warning", "metric_no_description", f"Chỉ tiêu {label} chưa có mô tả.", name, "metrics", mname,
                    "Mô tả giúp chatbot phân biệt với chỉ tiêu gần giống.")
            if not m.get("synonyms"):
                add("info", "metric_no_synonyms", f"Chỉ tiêu {label} chưa có cách người dùng gọi.", name, "metrics", mname)
            for s in m.get("synonyms") or []:
                key = " ".join(str(s).lower().split())
                if key:
                    synonym_owner.setdefault(key, []).append((name, mname))
        # cột
        for c in t.columns:
            if c.semantic_role in ("key", "label", "dimension", "time", "measure") and not c.display_name:
                add("info", "column_no_name", f"Cột {c.name} ({name}) có vai trò nhưng chưa có tên hiển thị.", name, "columns", c.name)
            if c.is_enum and not c.value_aliases and c.semantic_role in ("dimension", "row_kind"):
                add("info", "enum_no_aliases", f"Cột {c.display_name or c.name} ({name}) là danh sách cố định nhưng chưa khai cách gọi giá trị.",
                    name, "columns", c.name,
                    "Khai cách người dùng hay gọi từng giá trị (mã hoặc chữ trong dữ liệu → cách nói thường ngày) để chatbot lọc đúng.")

    # hai chỉ tiêu trùng một cách gọi → chatbot phải đoán
    for syn, owners in synonym_owner.items():
        uniq = sorted(set(owners))
        if len(uniq) > 1:
            tbl, mname = uniq[0]
            others = ", ".join(f"{t}.{m}" for t, m in uniq)
            add("warning", "synonym_clash", f"Cách gọi “{syn}” dùng cho {len(uniq)} chỉ tiêu: {others}.", tbl, "metrics", mname,
                "Giữ cách gọi ở một chỉ tiêu, hoặc nói rõ khác biệt trong mô tả.")

    # chủ đề
    based = set()
    for s in d.subjects:
        for t in s.get("base_tables") or []:
            based.add(t)
        for ref in s.get("default_filters") or []:
            t = d.tables.get(ref["table"])
            if not t or not any(f.get("name") == ref["filter"] for f in t.filters or []):
                add("error", "subject_filter_missing",
                    f"Chủ đề {s['label']} có điều kiện mặc định {ref['table']}.{ref['filter']} đã bị xoá.", ref["table"], "filters")
        for t in (s.get("base_tables") or []) + (s.get("tables") or []):
            if t not in d.tables:
                add("error", "subject_table_missing", f"Chủ đề {s['label']} chứa bảng {t} chưa khai / đã xoá.", None, None)
    # phân quyền (semantic/access.py): chính sách hỏng, và chủ đề quên khai khi chủ đề khác đã khai — lỗi hay gặp nhất của
    # access_filter ở Looker ("quên khai trên một Explore thì ai cũng thấy hết")
    from semantic import access as _acc

    guarded = [s for s in d.subjects if _acc.policies_of(s)]
    for s in d.subjects:
        for e in _acc.validate(d, s, _acc.policies_of(s)) if _acc.policies_of(s) else []:
            add("error", "access_policy_invalid", f"Chủ đề {s['label']}: {e}", None, None)
        if guarded and not _acc.policies_of(s):
            add("warning", "subject_no_access_policy",
                f"Chủ đề {s['label']} chưa khai quyền — mọi tài khoản đều xem được toàn bộ dữ liệu của chủ đề này.",
                None, None, hint="Các chủ đề khác đã khai quyền; khai cho chủ đề này, hoặc để vậy nếu là dữ liệu chung.")
    for name, t in d.tables.items():
        if name not in based and t.metrics:
            add("warning", "table_no_subject", f"Bảng {t.display_name or name} có chỉ tiêu nhưng chưa là bảng chính của chủ đề nào.",
                name, "general", hint="Không có chủ đề thì không áp được điều kiện mặc định.")

    # quy tắc có điều kiện
    for r in d.rules:
        for c in r.get("conditions") or []:
            t = d.tables.get(c.get("table"))
            if t is None or t.column(c.get("column")) is None:
                add("error", "rule_column_missing",
                    f"Quy tắc {r.get('label') or r['name']} dùng {c.get('table')}.{c.get('column')} không còn trong từ điển.",
                    c.get("table"), "columns")

    # quan hệ chờ duyệt (cảnh báo "đường nối thứ hai" tính sẵn ở sơ đồ)
    g = await dictionary_graph(domain)
    for e in g.get("edges") or []:
        if e.get("status") != "approved" and e.get("from_table") in d.tables and e.get("to_table") in d.tables:
            add("warning" if not e.get("warning") else "info", "relationship_pending",
                f"Quan hệ {e['from_table']}.{e['from_column']} → {e['to_table']}.{e['to_column']} đang chờ duyệt"
                + (f" — {e['warning']}" if e.get("warning") else "."),
                e["from_table"], "relationships")

    order = {"error": 0, "warning": 1, "info": 2}
    issues.sort(key=lambda x: (order[x["level"]], x["target"]["table"] or "", x["code"]))
    summary = {k: sum(1 for i in issues if i["level"] == k) for k in order}
    return {"issues": issues, "summary": summary, "tables": len(d.tables)}
