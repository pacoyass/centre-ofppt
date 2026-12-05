import { notFound } from "next/navigation";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Ledger, LedgerRow } from "@/components/ui/ledger";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { SkeletonRows, SkeletonText } from "@/components/ui/skeleton";
import { StatGrid, StatTile } from "@/components/ui/stat-tile";
import { STATUS_PILL_TONES, StatusPill } from "@/components/ui/status-pill";
import { Switch } from "@/components/ui/switch";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableEmpty,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export const metadata = {
  title: "Primitives review",
  robots: { index: false, follow: false },
};

/**
 * §F Phase 2 / §D.6 — "Storybook-style page (dev-only route) for review".
 *
 * Dev-only: `notFound()` throws `NEXT_HTTP_ERROR_FALLBACK;404` outside
 * development, so this surface never renders in a production build. The route
 * still sits behind the normal `proxy.js` auth gate, so it is reachable only by
 * a signed-in reviewer — no auth or public-route change was made for it.
 *
 * This is a Server Component. Every demo below is driven by serialisable props
 * (strings, elements, booleans) and Radix's uncontrolled `defaultValue` /
 * `defaultChecked`, so nothing here needs a client wrapper.
 */
export default function PrimitivesReviewPage() {
  if (process.env.NODE_ENV === "production") notFound();

  const rows = [
    {
      name: "Yassine Bennani",
      email: "y.bennani@ofppt.ma",
      role: "TEACHER",
      enrolments: 128,
    },
    {
      name: "Salma Idrissi",
      email: "s.idrissi@ofppt.ma",
      role: "ADMIN",
      enrolments: 0,
    },
    {
      name: "Omar Tazi",
      email: "o.tazi@ofppt.ma",
      role: "USER",
      enrolments: 42,
    },
  ];

  return (
    <main className="mx-auto flex w-full max-w-topos-wide flex-col gap-8 px-4 py-8 md:px-6">
      <PageHeader
        eyebrow="Design system"
        title="Primitives review"
        description="Every primitive in components/ui, rendered once for design review. Dev-only route; 404s under NODE_ENV=production."
      />

      <Section title="Breadcrumb">
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink href="#">Console</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbLink href="#">Users</BreadcrumbLink>
            </BreadcrumbItem>
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>Yassine Bennani</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </Section>

      <Section title="Buttons — variants and sizes">
        <div className="flex flex-wrap items-center gap-2">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Destructive</Button>
          <Button variant="link">Link</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs">xs</Button>
          <Button size="sm">sm</Button>
          <Button>default (32px)</Button>
          <Button size="lg">lg (36px)</Button>
        </div>
      </Section>

      <Section title="Status markers (§D.6: square + text — see note in report)">
        <div className="flex flex-wrap items-center gap-2">
          {Object.keys(STATUS_PILL_TONES).map((tone) => (
            <StatusPill key={tone} tone={tone} dot>
              {tone}
            </StatusPill>
          ))}
        </div>
      </Section>

      <Section title="Metric figures">
        <StatGrid columns={3}>
          <StatTile
            label="Enrolments"
            value="1,284"
            hint="+42 this term"
            tone="neutral"
          />
          <StatTile label="Active teachers" value="38" tone="success" />
          <StatTile
            label="Pending invitations"
            value="7"
            hint="Awaiting acceptance"
            tone="warning"
          />
        </StatGrid>
      </Section>

      <Section title="Ledger block">
        <Card>
          <CardHeader>
            <CardTitle>Record</CardTitle>
            <CardDescription>
              Label/value rows on hairline rules.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Ledger>
              <LedgerRow label="Centre">ISTA Hay Hassani</LedgerRow>
              <LedgerRow label="Academic year">2025 / 2026</LedgerRow>
              <LedgerRow label="Email">y.bennani@ofppt.ma</LedgerRow>
              <LedgerRow label="Role">TEACHER</LedgerRow>
            </Ledger>
          </CardContent>
        </Card>
      </Section>

      <Section title="Table — sticky header, numeric alignment, empty row">
        <Card>
          <CardContent>
            <Table>
              <TableHeader sticky>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead numeric>Enrolments</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.email}>
                    <TableCell className="font-medium">{r.name}</TableCell>
                    <TableCell>{r.email}</TableCell>
                    <TableCell>{r.role}</TableCell>
                    <TableCell numeric>{r.enrolments}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableCaption>Numeric columns use tabular figures.</TableCaption>
            </Table>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead>Email</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                <TableEmpty colSpan={2}>No users match this filter.</TableEmpty>
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </Section>

      <Section title="Pagination strip">
        <Pagination>
          <PaginationContent>
            <PaginationItem>
              <PaginationPrevious href="#" />
            </PaginationItem>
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
            <PaginationItem>
              <PaginationEllipsis />
            </PaginationItem>
            <PaginationItem>
              <PaginationNext href="#" />
            </PaginationItem>
          </PaginationContent>
        </Pagination>
      </Section>

      <Section title="Tabs — underlined (variant=&quot;line&quot;), not pills">
        <Tabs defaultValue="overview">
          <TabsList variant="line">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="enrolments">Enrolments</TabsTrigger>
            <TabsTrigger value="history">History</TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="py-3 text-topos-ink">
            Overview panel.
          </TabsContent>
          <TabsContent value="enrolments" className="py-3 text-topos-ink">
            Enrolments panel.
          </TabsContent>
          <TabsContent value="history" className="py-3 text-topos-ink">
            History panel.
          </TabsContent>
        </Tabs>
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">Pill variant</TabsTrigger>
            <TabsTrigger value="b">Second</TabsTrigger>
          </TabsList>
          <TabsContent value="a" className="py-3 text-topos-ink">
            Pill panel.
          </TabsContent>
          <TabsContent value="b" className="py-3 text-topos-ink">
            Second panel.
          </TabsContent>
        </Tabs>
      </Section>

      <Section title="Dialog and Sheet — focus trap + focus return">
        <div className="flex flex-wrap gap-2">
          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline">Open dialog</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Delete invitation</DialogTitle>
                <DialogDescription>
                  This cannot be undone. Focus is trapped here and returns to
                  the trigger on close.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <DialogClose asChild>
                  <Button variant="ghost">Cancel</Button>
                </DialogClose>
                <Button variant="destructive">Delete</Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Sheet>
            <SheetTrigger asChild>
              <Button variant="outline">Open sheet</Button>
            </SheetTrigger>
            <SheetContent side="right">
              <SheetHeader>
                <SheetTitle>Filters</SheetTitle>
                <SheetDescription>
                  The four side variants are top, right, bottom and left.
                </SheetDescription>
              </SheetHeader>
              <div className="p-4">
                <Ledger>
                  <LedgerRow label="Side">right</LedgerRow>
                </Ledger>
              </div>
              <SheetFooter>
                <SheetClose asChild>
                  <Button variant="outline">Close</Button>
                </SheetClose>
              </SheetFooter>
            </SheetContent>
          </Sheet>
        </div>
      </Section>

      <Section title="Form controls">
        <div className="grid gap-6 md:grid-cols-2">
          <Field label="Email" hint="Used for sign-in." required id="rv-email">
            <Input id="rv-email" type="email" placeholder="name@ofppt.ma" />
          </Field>
          <Field
            label="Invalid example"
            error="Enter a valid address."
            id="rv-bad"
          >
            <Input id="rv-bad" aria-invalid defaultValue="not-an-email" />
          </Field>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="rv-select">Role</Label>
            <Select defaultValue="teacher">
              <SelectTrigger id="rv-select">
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectLabel>Academic</SelectLabel>
                  <SelectItem value="teacher">TEACHER</SelectItem>
                  <SelectItem value="user">USER</SelectItem>
                </SelectGroup>
                <SelectGroup>
                  <SelectLabel>Administrative</SelectLabel>
                  <SelectItem value="admin">ADMIN</SelectItem>
                  <SelectItem value="superadmin">SUPERADMIN</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-col justify-end gap-3">
            <div className="flex items-center gap-2">
              <Checkbox id="rv-check" defaultChecked />
              <Label htmlFor="rv-check">Checkbox (checked)</Label>
            </div>
            <div className="flex items-center gap-2">
              <Switch id="rv-switch" defaultChecked />
              <Label htmlFor="rv-switch">Switch (on)</Label>
            </div>
          </div>
        </div>
      </Section>

      <Section title="Empty, error, loading and skeleton states">
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <CardContent>
              <EmptyState
                title="No enrolments yet"
                description="Enrolments appear once a student is attached to a group."
                action={<Button size="sm">Add enrolment</Button>}
              />
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <ErrorState
                title="Could not load users"
                message="The request failed. Try again."
              />
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <LoadingState message="Loading users…" />
            </CardContent>
          </Card>
          <Card>
            <CardContent className="flex flex-col gap-4">
              <SkeletonText lines={3} />
              <SkeletonRows rows={3} columns={3} />
            </CardContent>
          </Card>
        </div>
      </Section>
    </main>
  );
}

function Section({ title, children }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-topos-display text-sm font-medium text-topos-ink">
        {title}
      </h2>
      {children}
    </section>
  );
}
