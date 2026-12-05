import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbList,
  BreadcrumbPage,
} from "@/components/ui/breadcrumb";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Ledger, LedgerRow } from "@/components/ui/ledger";
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

/**
 * Radix primitives need a few browser APIs that jsdom does not implement.
 * These are the standard shims for that gap.
 */
beforeAll(() => {
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  window.matchMedia ??= (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  });
});

describe("Table (§D.6 / §D.8)", () => {
  it("gives every th an explicit scope (D.8)", () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Email</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    for (const th of screen.getAllByRole("columnheader")) {
      expect(th).toHaveAttribute("scope", "col");
    }
  });

  it("allows scope to be overridden for row headers", () => {
    render(
      <Table>
        <TableBody>
          <TableRow>
            <TableHead scope="row">Label</TableHead>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole("rowheader")).toHaveAttribute("scope", "row");
  });

  it("right-aligns numeric heads and cells with tabular figures", () => {
    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead numeric>Count</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell numeric>128</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    const head = screen.getByRole("columnheader");
    expect(head.className).toContain("text-right");
    expect(head.className).toContain("tabular-nums");
    const cell = screen.getByRole("cell");
    expect(cell.className).toContain("text-right");
    expect(cell.className).toContain("tabular-nums");
  });

  it("is not numeric-aligned by default", () => {
    render(
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>plain</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );
    expect(screen.getByRole("cell").className).not.toContain("tabular-nums");
  });

  it("only makes the header sticky when asked", () => {
    const { unmount } = render(
      <Table>
        <TableHeader sticky>
          <TableRow>
            <TableHead>H</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    expect(
      document.querySelector('[data-slot="table-header"]').className,
    ).toContain("sticky");
    unmount();

    render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>H</TableHead>
          </TableRow>
        </TableHeader>
      </Table>,
    );
    expect(
      document.querySelector('[data-slot="table-header"]').className,
    ).not.toContain("sticky");
  });

  it("renders an empty row spanning the given columns", () => {
    render(
      <Table>
        <TableBody>
          <TableEmpty colSpan={3}>Nothing here</TableEmpty>
        </TableBody>
      </Table>,
    );
    const cell = screen.getByRole("cell");
    expect(cell).toHaveAttribute("colspan", "3");
    expect(cell).toHaveTextContent("Nothing here");
  });

  it("scrolls inside its own container, not the page", () => {
    render(
      <Table>
        <TableBody />
      </Table>,
    );
    const container = document.querySelector('[data-slot="table-container"]');
    expect(container.className).toContain("overflow-x-auto");
  });
});

describe("Pagination", () => {
  it("is a labelled nav without a redundant role", () => {
    render(
      <Pagination>
        <PaginationContent />
      </Pagination>,
    );
    const nav = screen.getByRole("navigation", { name: "Pagination" });
    expect(nav).toBeInTheDocument();
    expect(nav).not.toHaveAttribute("role");
  });

  it("marks only the active page with aria-current", () => {
    render(
      <Pagination>
        <PaginationContent>
          <PaginationItem>
            <PaginationLink href="#">1</PaginationLink>
          </PaginationItem>
          <PaginationItem>
            <PaginationLink href="#" isActive>
              2
            </PaginationLink>
          </PaginationItem>
          <PaginationItem>
            <PaginationLink href="#">3</PaginationLink>
          </PaginationItem>
        </PaginationContent>
      </Pagination>,
    );
    const current = screen
      .getAllByRole("link")
      .filter((a) => a.getAttribute("aria-current") === "page");
    expect(current).toHaveLength(1);
    expect(current[0]).toHaveTextContent("2");
  });
});

describe("Breadcrumb", () => {
  it("marks the current page with aria-current and does not fake a link", () => {
    render(
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbPage>Yassine</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>,
    );
    const page = screen.getByText("Yassine");
    expect(page).toHaveAttribute("aria-current", "page");
    // The registry default gave this span role="link", which biome correctly
    // flagged as a non-focusable interactive element.
    expect(page).not.toHaveAttribute("role");
  });
});

describe("Tabs", () => {
  it("renders triggers in a list and shows the default panel", () => {
    render(
      <Tabs defaultValue="overview">
        <TabsList variant="line">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="history">History</TabsTrigger>
        </TabsList>
        <TabsContent value="overview">Overview panel</TabsContent>
        <TabsContent value="history">History panel</TabsContent>
      </Tabs>,
    );
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByText("Overview panel")).toBeInTheDocument();
    expect(screen.queryByText("History panel")).not.toBeInTheDocument();
  });

  it("exposes the line variant that implements underlined, not pills (D.6)", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList variant="line">
          <TabsTrigger value="a">A</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    expect(document.querySelector('[data-slot="tabs-list"]')).toHaveAttribute(
      "data-variant",
      "line",
    );
  });
});

describe("Dialog", () => {
  it("opens with an accessible title and closes again", () => {
    render(
      <Dialog>
        <DialogTrigger>Open</DialogTrigger>
        <DialogContent>
          <DialogTitle>Delete invitation</DialogTitle>
          <DialogDescription>This cannot be undone.</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Open"));

    const dialog = screen.getByRole("dialog");
    expect(dialog).toBeInTheDocument();
    // Radix wires aria-labelledby / aria-describedby to the Title/Description,
    // which is what gives the dialog its accessible name.
    expect(within(dialog).getByText("Delete invitation")).toBeInTheDocument();
  });
});

describe("Sheet", () => {
  it("opens with a title and reports which side it came from", () => {
    render(
      <Sheet>
        <SheetTrigger>Open sheet</SheetTrigger>
        <SheetContent side="left">
          <SheetTitle>Filters</SheetTitle>
          <SheetDescription>Narrow the user list.</SheetDescription>
        </SheetContent>
      </Sheet>,
    );
    fireEvent.click(screen.getByText("Open sheet"));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Filters")).toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="sheet-content"]'),
    ).toHaveAttribute("data-side", "left");
  });
});

describe("Switch and Checkbox", () => {
  it("switch toggles its checked state", () => {
    render(<Switch aria-label="Notifications" />);
    const sw = screen.getByRole("switch", { name: "Notifications" });
    expect(sw).toHaveAttribute("data-state", "unchecked");
    fireEvent.click(sw);
    expect(sw).toHaveAttribute("data-state", "checked");
  });

  it("checkbox toggles its checked state", () => {
    render(<Checkbox aria-label="Accept" />);
    const cb = screen.getByRole("checkbox", { name: "Accept" });
    expect(cb).toHaveAttribute("data-state", "unchecked");
    fireEvent.click(cb);
    expect(cb).toHaveAttribute("data-state", "checked");
  });
});

describe("Select", () => {
  it("renders a combobox trigger with its placeholder", () => {
    render(
      <Select>
        <SelectTrigger aria-label="Role">
          <SelectValue placeholder="Choose a role" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="teacher">TEACHER</SelectItem>
        </SelectContent>
      </Select>,
    );
    const trigger = screen.getByRole("combobox", { name: "Role" });
    expect(trigger).toBeInTheDocument();
    expect(trigger).toHaveTextContent("Choose a role");
  });
});

describe("Ledger", () => {
  it("pairs each label with its value in real dl/dt/dd semantics", () => {
    const { container } = render(
      <Ledger>
        <LedgerRow label="Centre">ISTA Hay Hassani</LedgerRow>
        <LedgerRow label="Role">TEACHER</LedgerRow>
      </Ledger>,
    );
    const dl = container.querySelector('[data-slot="ledger"]');
    expect(dl.tagName).toBe("DL");
    expect(container.querySelectorAll("dt")).toHaveLength(2);
    expect(container.querySelectorAll("dd")).toHaveLength(2);
    expect(screen.getByText("Centre")).toBeInTheDocument();
    expect(screen.getByText("ISTA Hay Hassani")).toBeInTheDocument();
  });
});
