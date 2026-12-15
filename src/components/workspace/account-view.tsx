"use client";

import { useMemo, useState } from "react";
import {
  Award,
  CalendarDays,
  Inbox,
  MailOpen,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Search } from "lucide-react";
import { OriginalLink } from "@/components/navigation/original-link";
import { ItemList } from "@/components/workspace/item-list";
import { useLibrary } from "@/hooks/use-library";
import type { AccountState } from "@/lib/ilias/account";
import { itemHref } from "@/lib/ilias/items";

export function AccountView({ state }: { state: AccountState }) {
  const demo = state.workspace.mode === "demo";
  const { library, toggleSave, remember } = useLibrary(state.workspace);
  const [query, setQuery] = useState("");
  const normalized = query.trim().toLowerCase();

  const events = useMemo(() => {
    const list = state.calendar?.events || [];
    if (!normalized) return list;
    return list.filter((event) =>
      `${event.title} ${event.dateLabel} ${event.description}`.toLowerCase().includes(normalized),
    );
  }, [state.calendar, normalized]);

  const messages = useMemo(() => {
    const list = state.mail?.messages || [];
    if (!normalized) return list;
    return list.filter((message) =>
      `${message.sender} ${message.subject}`.toLowerCase().includes(normalized),
    );
  }, [state.mail, normalized]);

  if (state.kind === "calendar") {
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <h1 className="page-title flex items-center gap-3">
            <CalendarDays className="size-7 text-primary" aria-hidden="true" />
            Calendar
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Your ILIAS appointments in agenda order. Creating or changing
            appointments stays in ILIAS.
          </p>
          <div className="max-w-md">
            <InputGroup>
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter appointments…"
                aria-label="Filter appointments"
              />
            </InputGroup>
          </div>
        </div>
        {state.calendar?.recognized ? (
          events.length ? (
            <ItemGroup aria-label="Appointments" className="flex flex-col gap-2">
              {events.map((event, index) => (
                <Item key={`${event.dateLabel}-${event.title}-${index}`} variant="outline">
                  <ItemMedia variant="icon">
                    <CalendarDays />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{event.title}</ItemTitle>
                    <ItemDescription>
                      {[event.dateLabel, event.description].filter(Boolean).join(" · ")}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <OriginalLink href={event.sourceUrl} compact>
                      ILIAS
                    </OriginalLink>
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          ) : (
            <Card>
              <CardContent className="text-sm text-muted-foreground">
                {normalized ? "No appointments match your filter." : "No upcoming appointments were listed."}
              </CardContent>
            </Card>
          )
        ) : (
          <Card>
            <CardContent className="flex flex-col gap-3">
              <p className="text-sm leading-relaxed text-muted-foreground">
                Achilias could not read this calendar layout. Your appointments
                are available in ILIAS.
              </p>
              <OriginalLink href={state.calendar?.sourceUrl || state.workspace.instance}>
                Open calendar in ILIAS
              </OriginalLink>
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  if (state.kind === "mail") {
    const unreadCount = (state.mail?.messages || []).filter((m) => m.unread).length;
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <h1 className="page-title flex items-center gap-3">
            <Inbox className="size-7 text-primary" aria-hidden="true" />
            Mail
            {unreadCount > 0 && <Badge variant="secondary">{unreadCount} unread</Badge>}
          </h1>
          <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
            Your ILIAS inbox. Opening a message, replying, or writing new mail
            stays in ILIAS — Achilias never sends mail for you.
          </p>
          <div className="max-w-md">
            <InputGroup>
              <InputGroupAddon>
                <Search aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Filter by sender or subject…"
                aria-label="Filter mail"
              />
            </InputGroup>
          </div>
        </div>
        {state.mail?.recognized ? (
          messages.length ? (
            <ItemGroup aria-label="Inbox messages" className="flex flex-col gap-2">
              {messages.map((message, index) => (
                <Item key={`${message.sourceUrl}-${index}`} variant="outline">
                  <ItemMedia variant="icon">
                    {message.unread ? <MailOpen /> : <Inbox />}
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle className={message.unread ? "font-semibold" : undefined}>
                      {message.subject}
                    </ItemTitle>
                    <ItemDescription>
                      {[message.sender, message.date].filter(Boolean).join(" · ")}
                      {message.unread ? " · Unread" : ""}
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button variant="outline" size="sm" asChild>
                      <a href={message.sourceUrl} target="_blank" rel="noopener noreferrer">
                        Open in ILIAS
                      </a>
                    </Button>
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          ) : (
            <Card>
              <CardContent className="text-sm text-muted-foreground">
                {normalized ? "No messages match your filter." : "This folder has no messages Achilias could list."}
              </CardContent>
            </Card>
          )
        ) : (
          <Card>
            <CardContent className="flex flex-col gap-3">
              <p className="text-sm leading-relaxed text-muted-foreground">
                Achilias could not read this mail layout. Your mailbox is
                available in ILIAS.
              </p>
              <OriginalLink href={state.mail?.sourceUrl || state.workspace.instance}>
                Open mail in ILIAS
              </OriginalLink>
            </CardContent>
          </Card>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <h1 className="page-title flex items-center gap-3">
          <Award className="size-7 text-primary" aria-hidden="true" />
          Results &amp; grades
        </h1>
        <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">
          Every test, survey, and exercise in your courses, in one place.
          Open one to see its information and status here; marks, attempts,
          and results are managed in ILIAS. ILIAS has no single account-wide
          grade average, so Achilias does not invent one.
        </p>
      </div>
      {state.gradedWork.length ? (
        <ItemList
          items={
            normalized
              ? state.gradedWork.filter((item) =>
                  `${item.title} ${item.context || ""}`.toLowerCase().includes(normalized),
                )
              : state.gradedWork
          }
          layout="list"
          saved={library.saved}
          demo={demo}
          connection={state.workspace.storageKey}
          onOpen={(item) => {
            remember(item);
            const href = itemHref(item, demo);
            if (href.startsWith("/")) window.location.href = href;
            else window.open(href, "_blank", "noopener,noreferrer");
          }}
          onVisit={remember}
          onToggleSave={toggleSave}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>No graded work found yet</CardTitle>
            <CardDescription>
              {state.gradedWorkComplete
                ? "None of your courses listed a test, survey, or exercise Achilias could see."
                : "Open a course once, then come back — Achilias discovers its tests and exercises as you browse."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <OriginalLink href={state.workspace.instance}>Open ILIAS</OriginalLink>
          </CardContent>
        </Card>
      )}
    </div>
  );
}