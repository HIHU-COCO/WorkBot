"""Assemble UTF-8 text sections into a new Word document without third-party packages."""

import argparse
from io import BytesIO
from pathlib import Path
import re
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
TYPES = "application/vnd.openxmlformats-officedocument.wordprocessingml"
CONTENT_TYPES = f"""<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Override PartName="/word/document.xml" ContentType="{TYPES}.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="{TYPES}.styles+xml"/>
</Types>"""


def relationship(kind, target):
    return f"""<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="{REL}/{kind}" Target="{target}"/>
</Relationships>"""


def style(name, size, level=None, *, line=330, after=120):
    heading = level is not None
    outline = f'<w:outlineLvl w:val="{level}"/>' if heading and level >= 0 else ""
    return f"""<w:style w:type="paragraph" w:styleId="{name}">
<w:name w:val="{name.replace('Heading', 'heading ')}"/>
<w:pPr>{'<w:keepNext/>' if heading else ''}
<w:spacing w:before="{240 if heading else 0}" w:after="{after}" w:line="{line}" w:lineRule="auto"/>
{outline}</w:pPr>
<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="Microsoft YaHei"/>
{'<w:b/>' if heading else ''}<w:color w:val="{'1F4E79' if heading else '222222'}"/>
<w:sz w:val="{size}"/></w:rPr></w:style>"""


def paragraph(text, name="Normal", header=False):
    bold = "<w:rPr><w:b/></w:rPr>" if header else ""
    return (f'<w:p><w:pPr><w:pStyle w:val="{name}"/></w:pPr>'
            f'<w:r>{bold}<w:t xml:space="preserve">{escape(text)}</w:t></w:r></w:p>')


def table(rows):
    columns = len(rows[0])
    if any(len(row) != columns for row in rows):
        raise ValueError("Uneven table columns")
    # Reserve more room for descriptions than labels, without letting a
    # single long cell squeeze the other columns out of the printable area.
    weights = [max(8, min(30, max(map(len, cells)))) for cells in zip(*rows)]
    total = sum(weights)
    widths = [9026 * weight // total for weight in weights]
    borders = "".join(f'<w:{side} w:val="single" w:sz="4" w:color="C8D6E5"/>'
                      for side in ("top", "left", "bottom", "right", "insideH", "insideV"))
    yield (f'<w:tbl><w:tblPr><w:tblBorders>{borders}</w:tblBorders>'
           '<w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="90" w:type="dxa"/>'
           '<w:bottom w:w="60" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>')
    yield '<w:tblGrid>' + ''.join(f'<w:gridCol w:w="{w}"/>' for w in widths) + '</w:tblGrid>'
    for index, row in enumerate(rows):
        yield '<w:tr><w:trPr><w:cantSplit/>' + ('<w:tblHeader/>' if index == 0 else '') + '</w:trPr>'
        for width, cell in zip(widths, row):
            fill = '<w:shd w:val="clear" w:fill="E8F0F8"/>' if index == 0 else ''
            yield (f'<w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/>{fill}</w:tcPr>'
                   f'{paragraph(cell, "CellText", header=index == 0)}</w:tc>')
        yield '</w:tr>'
    yield '</w:tbl>'


def section(path):
    text = path.read_text(encoding="utf-8-sig").strip()
    if not text:
        raise ValueError(f"Empty section: {path}")
    rows = []
    for line in text.splitlines() + [""]:
        line = line.strip()
        if line.startswith("|") and line.endswith("|") and len(line) > 1:
            cells = [cell.strip() for cell in line[1:-1].split("|")]
            if len(rows) != 1 or not all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells):
                rows.append(cells)
            continue
        if rows:
            yield from table(rows)
            rows.clear()
        heading = re.fullmatch(r"(#{1,4})\s+(.+)", line)
        if heading:
            level = len(heading[1]) - 1
            yield paragraph(heading[2], f"Heading{level}" if level else "Title")
        elif line:
            yield paragraph(line)


def assemble(output, parts):
    if output.suffix.lower() != ".docx":
        raise ValueError("Output must be a new .docx file")
    body = "".join(block for path in parts for block in section(path))
    styles = (style("Normal", 22) + style("CellText", 20, line=260, after=0)
              + style("Title", 40, -1) + style("Heading1", 32, 0)
              + style("Heading2", 28, 1) + style("Heading3", 24, 2))
    document = f"""<w:document xmlns:w="{W}"><w:body>{body}
<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>
<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"
 w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>"""
    # Validate the whole package before publishing anything into the workspace.
    buffer = BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", CONTENT_TYPES)
        archive.writestr("_rels/.rels", relationship("officeDocument", "word/document.xml"))
        archive.writestr("word/_rels/document.xml.rels", relationship("styles", "styles.xml"))
        archive.writestr("word/styles.xml", f'<w:styles xmlns:w="{W}">{styles}</w:styles>')
        archive.writestr("word/document.xml", document)
    with ZipFile(buffer) as archive:
        for name in archive.namelist():
            ET.fromstring(archive.read(name))
    with output.open("xb") as dest:
        dest.write(buffer.getbuffer())


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("parts", type=Path, nargs="+")
    args = parser.parse_args()
    try:
        assemble(args.output, args.parts)
    except (ValueError, OSError, ET.ParseError) as error:
        parser.error(str(error))
    print(f"Saved {len(args.parts)} section file(s).")
