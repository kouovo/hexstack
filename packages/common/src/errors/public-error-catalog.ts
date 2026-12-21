import { isDomainError, type DomainError, type ErrorKind } from "../ddd/domain-error";
import { HTTP_STATUS, type PublicError, type PublicErrorMap } from "./public-error";

type Projector = (error: DomainError) => PublicError;

export type PublicErrorResponse = {
  readonly status: (typeof HTTP_STATUS)[ErrorKind];
  readonly body: PublicError;
};

/**
 * Public exposure is an explicit allowlist, never inferred from kind or the developer message. Each bounded context
 * contributes projections for its own errors; an error without one is reported as an internal error.
 */
export interface PublicErrorCatalog {
  isKnown(error: unknown): error is DomainError;
  project(error: DomainError): PublicError;
  projectHttp(error: unknown): PublicErrorResponse | undefined;
}

export function createPublicErrorCatalog(maps: readonly PublicErrorMap<any>[]): PublicErrorCatalog {
  const projectors = new Map<string, Projector>();
  for (const map of maps) {
    for (const [tag, projector] of Object.entries(map)) {
      if (projectors.has(tag)) throw new Error(`Public error projection already registered: ${tag}`);
      projectors.set(tag, projector as Projector);
    }
  }

  const isKnown = (error: unknown): error is DomainError => isDomainError(error) && projectors.has(error._tag);

  const project = (error: DomainError): PublicError => {
    const projector = projectors.get(error._tag);
    if (!projector) throw new Error(`No public projection for ${error._tag}`);
    return projector(error);
  };

  const projectHttp = (error: unknown): PublicErrorResponse | undefined => {
    if (!isKnown(error)) return undefined;
    return { status: HTTP_STATUS[error.kind], body: project(error) };
  };

  return { isKnown, project, projectHttp };
}
