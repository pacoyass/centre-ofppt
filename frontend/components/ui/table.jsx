"use client";

import { cn } from "@/lib/utils";

function Table({ className, ...props }) {
  return (
    <div
      data-slot="table-container"
      className="relative w-full overflow-x-auto"
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-xs", className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, sticky = false, ...props }) {
  return (
    <thead
      data-slot="table-header"
      className={cn(
        "[&_tr]:border-b",
        // §D.6 "sticky header". Opt-in: it only takes effect when the caller's
        // container has a bounded height, so it stays off by default to avoid
        // changing any existing table's appearance.
        sticky && "sticky top-0 z-10 bg-card",
        className,
      )}
      {...props}
    />
  );
}

function TableBody({ className, ...props }) {
  return (
    <tbody
      data-slot="table-body"
      className={cn("[&_tr:last-child]:border-0", className)}
      {...props}
    />
  );
}

function TableFooter({ className, ...props }) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn(
        "border-t bg-muted/50 font-medium [&>tr]:last:border-b-0",
        className,
      )}
      {...props}
    />
  );
}

function TableRow({ className, ...props }) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "border-b transition-colors hover:bg-muted/50 has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, scope = "col", numeric = false, ...props }) {
  return (
    <th
      data-slot="table-head"
      // §D.8 requires explicit `th scope` for table semantics rather than
      // relying on the implicit column scope AT infers inside `<thead>`.
      scope={scope}
      className={cn(
        "h-10 px-2 text-left align-middle font-medium whitespace-nowrap text-foreground [&:has([role=checkbox])]:pr-0",
        // §D.6 "numeric alignment".
        numeric && "text-right tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, numeric = false, ...props }) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0",
        // §D.6 "numeric alignment" — right-aligned with tabular figures so
        // digits line up column-wise.
        numeric && "text-right tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

/**
 * §D.6 "empty row". Render inside `<TableBody>` in place of data rows; the
 * consumer supplies the copy and the column count to span.
 */
function TableEmpty({ colSpan, className, children, ...props }) {
  return (
    <TableRow>
      <TableCell
        colSpan={colSpan}
        className={cn("h-24 text-center text-muted-foreground", className)}
        {...props}
      >
        {children}
      </TableCell>
    </TableRow>
  );
}

function TableCaption({ className, ...props }) {
  return (
    <caption
      data-slot="table-caption"
      className={cn("mt-4 text-xs text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableEmpty,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
};
