from dataclasses import dataclass
from pathlib import Path

import pymupdf
from docx import Document
from docx.table import Table
from docx.text.paragraph import Paragraph

from pptx import Presentation
from pptx.shapes.group import GroupShape

@dataclass
class ParsedPage:
    page_number: int
    text: str


def parse_pdf(file_path: str | Path) -> list[ParsedPage]:
    pages = []

    with pymupdf.open(str(file_path)) as document:
        if not document.is_pdf:
            raise ValueError("The file is not a PDF document.")

        if document.needs_pass:
            raise ValueError("Password-protected PDF is not supported.")

        for page_number, page in enumerate(document, start=1):
            text = page.get_text("text", sort=True).strip()

            pages.append(
                ParsedPage(
                    page_number=page_number,
                    text=text
                )
            )

    return pages

@dataclass


class ParsedBlock:
    block_number: int
    block_type: str
    text: str


def parse_docx(file_path: str | Path) -> list[ParsedBlock]:
    document = Document(str(file_path))
    blocks = []

    for block_number, item in enumerate(
        document.iter_inner_content(), start=1
    ):
        if isinstance(item, Paragraph):
            text = item.text.strip()
            block_type = "paragraph"

        elif isinstance(item, Table):
            rows = []

            for row in item.rows:
                cells = [
                    cell.text.strip()
                    for cell in row.cells
                ]
                rows.append(" | ".join(cells))

            text = "\n".join(rows)
            block_type = "table"

        else:
            continue

        blocks.append(
            ParsedBlock(
                block_number=block_number,
                block_type=block_type,
                text=text
            )
        )

    return blocks

@dataclass
class ParsedSlide:
    slide_number: int
    text: str


def _extract_shape_text(shape) -> list[str]:
    texts = []

    if isinstance(shape, GroupShape):
        for child in shape.shapes:
            texts.extend(_extract_shape_text(child))

    elif shape.has_table:
        for row in shape.table.rows:
            cells = [
                cell.text.strip()
                for cell in row.cells
            ]
            texts.append(" | ".join(cells))

    elif shape.has_text_frame:
        text = shape.text_frame.text.replace("\v", "\n").strip()

        if text:
            texts.append(text)

    return texts


def parse_pptx(file_path: str | Path) -> list[ParsedSlide]:
    presentation = Presentation(str(file_path))
    slides = []

    for slide_number, slide in enumerate(
        presentation.slides, start=1
    ):
        texts = []

        for shape in slide.shapes:
            texts.extend(_extract_shape_text(shape))

        slides.append(
            ParsedSlide(
                slide_number=slide_number,
                text="\n".join(texts).strip()
            )
        )

    return slides

@dataclass
class ParsedUnit:
    locator_type: str
    locator_number: int
    text: str
    block_type: str | None = None


@dataclass
class ParsedDocument:
    source_name: str
    file_type: str
    units: list[ParsedUnit]
def parse_document(file_path: str | Path) -> ParsedDocument:
    path = Path(file_path)
    file_type = path.suffix.lower().lstrip(".")

    if file_type not in {"pdf", "docx", "pptx"}:
        raise ValueError(
            f"Unsupported file type: {file_type}"
        )

    if not path.is_file():
        raise FileNotFoundError(str(path))

    units = []

    if file_type == "pdf":
        for page in parse_pdf(path):
            units.append(
                ParsedUnit(
                    locator_type="page",
                    locator_number=page.page_number,
                    text=page.text
                )
            )

    elif file_type == "docx":
        for block in parse_docx(path):
            units.append(
                ParsedUnit(
                    locator_type="block",
                    locator_number=block.block_number,
                    text=block.text,
                    block_type=block.block_type
                )
            )

    elif file_type == "pptx":
        for slide in parse_pptx(path):
            units.append(
                ParsedUnit(
                    locator_type="slide",
                    locator_number=slide.slide_number,
                    text=slide.text
                )
            )

    return ParsedDocument(
        source_name=path.name,
        file_type=file_type,
        units=units
    )  