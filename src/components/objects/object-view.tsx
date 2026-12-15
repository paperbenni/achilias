"use client";

import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  BookOpen,
  FileText,
  ListTree,
  Play,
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
import { OriginalLink } from "@/components/navigation/original-link";
import { ItemList } from "@/components/workspace/item-list";
import { iconFor } from "@/components/workspace/item-icon";
import { useLibrary } from "@/hooks/use-library";
import { itemHref, itemKey, typeNames } from "@/lib/ilias/items";
import type { Item as ResourceItem } from "@/lib/ilias/types";
import { objectHrefFor, type ObjectState } from "@/lib/ilias/object-types";

export function ObjectView({ state }: { state: ObjectState }) {
  const demo = state.workspace.mode === "demo";
  const { library, toggleSave, remember } = useLibrary(state.workspace);
  const object = state.object;
  const typeName = typeNames[state.type] || "ILIAS object";

  if (state.child) {
    const child = state.child;
    return (
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-3">
          <Button variant="ghost" size="sm" className="w-fit px-0" asChild>
            <Link href={objectHrefFor(state.type, state.id, demo)} prefetch={false}>
              <ArrowLeft data-icon="inline-start" />
              Back to {object?.title || typeName}
            </Link>
          </Button>
          <h1 className="page-title">{child.title}</h1>
          {object && (
            <p className="text-sm text-muted-foreground">
              {object.title} · {typeName}
            </p>
          )}
        </div>
        {child.recognized ? (
          <Card>
            <CardContent>
              {child.bodyHtml ? (
                <div
                  className="forum-prose"
                  dangerouslySetInnerHTML={{ __html: child.bodyHtml }}
                />
              ) : (
                <div className="flex flex-col gap-3">
                  {child.text.map((paragraph, index) => (
                    <p key={index} className="leading-relaxed">
                      {paragraph}
                    </p>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="flex flex-col gap-3">
              <p className="text-sm leading-relaxed text-muted-foreground">
                Achilias could not read this page’s layout. The content is
                available in ILIAS.
              </p>
              <OriginalLink href={child.sourceUrl}>Open this page in ILIAS</OriginalLink>
            </CardContent>
          </Card>
        )}
        <div className="flex flex-wrap gap-2">
          <OriginalLink href={child.sourceUrl}>Open this page in ILIAS</OriginalLink>
        </div>
      </div>
    );
  }

  if (!object) {
    return (
      <div className="flex flex-col gap-4">
        <h1 className="page-title">{state.workspace.page.title}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {state.workspace.error ||
            "Sign in to load this content from ILIAS."}
        </p>
        <OriginalLink href={objectHrefFor(state.type, state.id, false)}>
          Open in ILIAS
        </OriginalLink>
      </div>
    );
  }

  const ObjectTypeIcon = iconFor(state.type);
  const selfItem: ResourceItem = {
    id: state.id,
    type: state.type,
    title: object.title,
    description: object.description,
    meta: typeName,
    sourceUrl: object.sourceUrl,
    available: true,
  };
  const isSaved = library.saved.some((item) => itemKey(item) === itemKey(selfItem));
  const primaryAction = object.actions.find((action) =>
    /(?:start|begin|take|answer|vote|book|join)/i.test(action.title),
  );

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{typeName}</Badge>
          {object.properties
            .filter((property) => /status|attempt|progress|fortschritt|versuch/i.test(property.name))
            .slice(0, 2)
            .map((property) => (
              <Badge key={property.name} variant="outline">
                {property.name}: {property.value}
              </Badge>
            ))}
        </div>
        <h1 className="page-title">{object.title}</h1>
        {object.description && (
          <p className="max-w-3xl leading-relaxed text-muted-foreground">
            {object.description}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {primaryAction && (
            <Button asChild>
              <a href={primaryAction.url} target="_blank" rel="noopener noreferrer">
                <Play data-icon="inline-start" />
                {primaryAction.title} in ILIAS
              </a>
            </Button>
          )}
          <Button
            variant={primaryAction ? "outline" : "default"}
            onClick={() => toggleSave(selfItem)}
            aria-pressed={isSaved}
          >
            <Bookmark data-icon="inline-start" className={isSaved ? "fill-current" : undefined} />
            {isSaved ? "Saved" : "Save for later"}
          </Button>
          <OriginalLink href={object.sourceUrl} compact>
            Open original in ILIAS
          </OriginalLink>
        </div>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Reading here is safe: Achilias only opens ILIAS pages. Starting,
          answering, voting, or booking stays in ILIAS, where your attempt is
          created deliberately.
        </p>
      </div>

      {!object.recognized && (
        <Card>
          <CardContent className="flex flex-col gap-3">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Achilias could not read this {typeName.toLowerCase()} page’s
              layout. Its actions and content are available in ILIAS.
            </p>
            <OriginalLink href={object.sourceUrl}>Open in ILIAS</OriginalLink>
          </CardContent>
        </Card>
      )}

      {object.bodyHtml && (
        <Card>
          <CardContent>
            <div
              className="forum-prose"
              dangerouslySetInnerHTML={{ __html: object.bodyHtml }}
            />
          </CardContent>
        </Card>
      )}

      {object.sections.map((section) => (
        <Card key={section.heading}>
          <CardHeader>
            <CardTitle>{section.heading}</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-8 gap-y-3 sm:grid-cols-2">
              {section.properties.map((property) => (
                <div key={`${property.name}-${property.value}`} className="flex flex-col gap-0.5">
                  <dt className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                    {property.name}
                  </dt>
                  <dd className="text-sm leading-relaxed">{property.value}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>
      ))}

      {!object.bodyHtml && object.text.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="size-4 text-primary" aria-hidden="true" />
              Introduction
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {object.text.map((paragraph, index) => (
              <p key={index} className="leading-relaxed">
                {paragraph}
              </p>
            ))}
          </CardContent>
        </Card>
      )}

      {object.links.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="section-title flex items-center gap-2">
            <ListTree className="size-4 text-primary" aria-hidden="true" />
            Contents
          </h2>
          <ItemGroup aria-label={`Contents of ${object.title}`} className="flex flex-col gap-2">
            {object.links.map((link, index) => (
              <Item key={`${link.url}-${index}`} variant="outline" className="relative">
                <ItemMedia variant="icon">
                  <BookOpen />
                </ItemMedia>
                <ItemContent>
                  <ItemTitle>
                    <Link
                      href={objectHrefFor(state.type, state.id, demo, index)}
                      prefetch={false}
                      onClick={() => remember({ ...selfItem, title: link.title })}
                      className="after:absolute after:inset-0"
                    >
                      {link.title}
                    </Link>
                  </ItemTitle>
                  <ItemDescription>Read in Achilias</ItemDescription>
                </ItemContent>
                <ItemActions>
                  <Button variant="ghost" size="icon-sm" asChild aria-label={`Open ${link.title} in ILIAS`}>
                    <a href={link.url} target="_blank" rel="noopener noreferrer" className="relative z-10">
                      <ArrowUpRight />
                    </a>
                  </Button>
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
        </section>
      )}

      {object.items.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className="section-title">In this {typeName.toLowerCase()}</h2>
          <ItemList
            items={object.items}
            layout="list"
            saved={library.saved}
            demo={demo}
            connection={state.workspace.storageKey}
            onOpen={(item) => {
              remember(item);
              const href = itemHref(item, demo);
              if (href.startsWith("/")) {
                window.location.href = href;
              } else {
                window.open(href, "_blank", "noopener,noreferrer");
              }
            }}
            onVisit={remember}
            onToggleSave={toggleSave}
          />
        </section>
      )}

      {object.actions.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>More in ILIAS</CardTitle>
            <CardDescription>
              These actions open the original ILIAS page, where ILIAS applies
              your permissions.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ItemGroup aria-label="Actions in ILIAS" className="flex flex-col gap-2">
              {object.actions.map((action) => (
                <Item key={`${action.title}-${action.url}`} variant="outline" className="relative">
                  <ItemMedia variant="icon">
                    <ObjectTypeIcon />
                  </ItemMedia>
                  <ItemContent>
                    <ItemTitle>{action.title}</ItemTitle>
                    <ItemDescription>Opens in ILIAS</ItemDescription>
                  </ItemContent>
                  <ItemActions>
                    <Button variant="ghost" size="icon-sm" asChild aria-label={`${action.title} in ILIAS`}>
                      <a href={action.url} target="_blank" rel="noopener noreferrer" className="relative z-10">
                        <ArrowUpRight />
                      </a>
                    </Button>
                  </ItemActions>
                </Item>
              ))}
            </ItemGroup>
          </CardContent>
        </Card>
      )}
    </div>
  );
}