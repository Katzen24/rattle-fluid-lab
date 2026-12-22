from __future__ import annotations

import csv
import io

from openpyxl import Workbook
from openpyxl.styles import Font
from openpyxl.utils import get_column_letter

from web.store import SCHEMA, TABLES, Store

MEDIA = {
    "csv": "text/csv; charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "sql": "application/sql",
}
SHEETS = {"results": "Results", "forces": "Forces", "field": "Flow field"}
FORMULA_STARTS = ("=", "+", "-", "@", "\t", "\r")


def plain(value: object) -> object:
    if isinstance(value, str) and value.startswith(FORMULA_STARTS):
        return f"'{value}"
    return value


def as_csv(store: Store, content: str, identity: int | None) -> bytes:
    columns, rows = store.rows(content, identity)
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(columns)
    writer.writerows([plain(value) for value in row] for row in rows)
    return b"\xef\xbb\xbf" + out.getvalue().encode()


def as_xlsx(store: Store, identity: int | None) -> bytes:
    book = Workbook()
    book.remove(book.active)
    for content, title in SHEETS.items():
        if content == "field" and identity is None:
            continue
        columns, rows = store.rows(content, identity)
        sheet = book.create_sheet(title)
        if content == "results" and identity is not None:
            sheet.append(["Quantity", "Value"])
            for pair in zip(columns, rows[0], strict=True):
                sheet.append([plain(value) for value in pair])
            sheet.column_dimensions["A"].width = 24
            sheet.column_dimensions["B"].width = 48
        else:
            sheet.append(columns)
            for row in rows:
                sheet.append([plain(value) for value in row])
            for index, column in enumerate(columns, start=1):
                sheet.column_dimensions[get_column_letter(index)].width = max(12, len(column) + 2)
        for cell in sheet[1]:
            cell.font = Font(bold=True)
        sheet.freeze_panes = "A2"
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


def literal(value: object) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, str):
        return "'" + value.replace("'", "''") + "'"
    return repr(value)


def as_sql(store: Store, identity: int | None) -> bytes:
    out = ["PRAGMA foreign_keys = OFF;", "BEGIN;", SCHEMA.strip()]
    for content, table in TABLES.items():
        columns, rows = store.rows(content, identity)
        names = ", ".join(columns)
        for start in range(0, len(rows), 400):
            values = ",\n".join(f"({', '.join(map(literal, row))})" for row in rows[start : start + 400])
            out.append(f"INSERT INTO {table} ({names}) VALUES\n{values};")
    out.append("COMMIT;")
    return ("\n".join(out) + "\n").encode()


def export(store: Store, kind: str, content: str, identity: int | None) -> bytes:
    if kind == "csv":
        return as_csv(store, content, identity)
    if kind == "xlsx":
        return as_xlsx(store, identity)
    return as_sql(store, identity)
