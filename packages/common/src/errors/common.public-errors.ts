import type { CommonError } from "./common.errors";
import type { PublicErrorMap } from "./public-error";

/** Public projection of the common error catalog; tags are preserved, messages are client-safe. */
export const COMMON_PUBLIC_ERRORS = {
  IdentifierRequiredError: (error) => ({ _tag: error._tag, message: "An identifier is required." }),
  StateTransitionNotAllowedError: (error) => ({ _tag: error._tag, message: "The requested state transition is not allowed." }),
  ConflictError: (error) => ({ _tag: error._tag, message: error.message }),
  UnauthorizedError: (error) => ({ _tag: error._tag, message: error.message }),
  ForbiddenError: (error) => ({ _tag: error._tag, message: error.message }),
  NotFoundError: (error) => ({ _tag: error._tag, message: error.message }),
  NotImplementedError: (error) => ({ _tag: error._tag, message: error.message }),
  ResourceBusyError: (error) => ({ _tag: error._tag, message: error.message }),
  LockContentionError: (error) => ({ _tag: error._tag, message: error.message }),
  TooManyRequestsError: (error) => ({ _tag: error._tag, message: error.message }),
} satisfies PublicErrorMap<CommonError>;
