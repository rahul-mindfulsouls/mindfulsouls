if (!customElements.get("subscription-form")) {
    customElements.define(
        "subscription-form",
        class ProductForm extends HTMLElement {
            constructor() {
                super();

                this.form = this.querySelector("form");
                this.form.querySelector("[name=id]").disabled = false;
                this.form.addEventListener(
                    "submit",
                    this.onSubmitHandler.bind(this),
                );
                this.cart =
                    document.querySelector("cart-drawer") ||
                    document.querySelector("cart-notification");
                this.submitButton = this.querySelector('[type="submit"]');
                if (document.querySelector("cart-drawer"))
                    this.submitButton.setAttribute("aria-haspopup", "dialog");

                this.hideErrors = this.dataset.hideErrors === "true";
            }

            onSubmitHandler(evt) {
                evt.preventDefault();
                console.log("onSubmitHandler called");
                if (this.submitButton.getAttribute("aria-disabled") === "true")
                    return;

                this.handleErrorMessage();

                this.submitButton.setAttribute("aria-disabled", true);
                this.submitButton.classList.add("loading");
                if (this.querySelector(".loading-overlay__spinner"))
                    this.querySelector(
                        ".loading-overlay__spinner",
                    ).classList.remove("hidden");

                const formData = this.getFormData();
                if (this.cart) {
                    formData.append(
                        "sections",
                        this.cart
                            .getSectionsToRender()
                            .map((section) => section.id),
                    );
                    formData.append("sections_url", window.location.pathname);
                    this.cart.setActiveElement(document.activeElement);
                }

                const config = fetchConfig("javascript");
                config.headers["X-Requested-With"] = "XMLHttpRequest";
                const cartAddBody = this.getCartAddBody(formData);
                if (cartAddBody instanceof FormData) {
                    delete config.headers["Content-Type"];
                    config.body = cartAddBody;
                } else {
                    config.body = JSON.stringify(cartAddBody);
                }

                console.log("config", config);

                fetch(`${routes.cart_add_url}`, config)
                    .then((response) => response.json())
                    .then(async (response) => {
                        if (response.status) {
                            publish(PUB_SUB_EVENTS.cartError, {
                                source: "subscription-form",
                                productVariantId: formData.get("id"),
                                errors: response.description,
                                message: response.message,
                            });
                            this.handleErrorMessage(response.description);

                            const soldOutMessage =
                                this.submitButton.querySelector(
                                    ".sold-out-message",
                                );
                            if (!soldOutMessage) return;
                            this.submitButton.setAttribute(
                                "aria-disabled",
                                true,
                            );
                            this.submitButton
                                .querySelector("span")
                                .classList.add("hidden");
                            soldOutMessage.classList.remove("hidden");
                            this.error = true;
                            return;
                        }

                        let cartState = response;
                        console.log("response", response);
                        try {
                            console.log("before discountResponse");
                            const discountResponse =
                                await this.applyAutomaticDiscount();
                            console.log("discountResponse", discountResponse);
                            cartState =
                                (discountResponse?.sections
                                    ? discountResponse
                                    : await this.getUpdatedCartState()) ||
                                discountResponse ||
                                response;
                        } catch (error) {
                            console.error("error", error);
                        }

                        if (!this.cart) {
                            if (window.routes.cart_type === "page")
                                window.location = window.routes.cart_url;
                            return;
                        }

                        if (!this.error)
                            publish(PUB_SUB_EVENTS.cartUpdate, {
                                source: "subscription-form",
                                productVariantId: formData.get("id"),
                            });
                        this.error = false;
                        const quickAddModal = this.closest("quick-add-modal");
                        if (quickAddModal) {
                            document.body.addEventListener(
                                "modalClosed",
                                () => {
                                    setTimeout(() => {
                                        this.cart.renderContents(cartState);
                                    });
                                },
                                { once: true },
                            );
                            quickAddModal.hide(true);
                        } else {
                            this.cart.renderContents(cartState);
                        }
                    })
                    .catch((e) => {
                        console.error("major error", e);
                    })
                    .finally(() => {
                        this.submitButton.classList.remove("loading");
                        if (
                            this.cart &&
                            this.cart.classList.contains("is-empty")
                        )
                            this.cart.classList.remove("is-empty");
                        if (!this.error)
                            this.submitButton.removeAttribute("aria-disabled");
                        if (this.querySelector(".loading-overlay__spinner"))
                            this.querySelector(
                                ".loading-overlay__spinner",
                            ).classList.add("hidden");
                    });
            }

            getFormData() {
                const formData = new FormData(this.form);
                if (!this.form.id) return formData;

                const escapedFormId =
                    window.CSS && typeof CSS.escape === "function"
                        ? CSS.escape(this.form.id)
                        : this.form.id.replace(/"/g, '\\"');

                document
                    .querySelectorAll(`[form="${escapedFormId}"]`)
                    .forEach((field) => {
                        if (!field.name || field.disabled) return;
                        if (
                            (field.type === "radio" ||
                                field.type === "checkbox") &&
                            !field.checked
                        )
                            return;
                        if (formData.has(field.name)) return;

                        formData.append(field.name, field.value);
                    });

                return formData;
            }

            getCartAddBody(formData) {
                const items = [];
                let hasAdditionalItems = false;
                const mainItem = {
                    id: Number(formData.get("id")),
                    quantity: Number(formData.get("quantity") || 1),
                };

                if (!mainItem.id) return formData;

                if (formData.get("selling_plan")) {
                    mainItem.selling_plan = formData.get("selling_plan");
                }

                const properties = this.getNestedFormValues(
                    formData,
                    /^properties\[(.+)\]$/,
                );
                if (Object.keys(properties).length) {
                    mainItem.properties = properties;
                }

                items[0] = mainItem;

                for (const [key, value] of formData.entries()) {
                    const match =
                        key.match(
                            /^items\[(\d+)\]\[(id|quantity|selling_plan)\]$/,
                        ) ||
                        key.match(/^items\[(\d+)\](id|quantity|selling_plan)$/);

                    if (!match || !value) continue;

                    const index = Number(match[1]);
                    const field = match[2];
                    items[index] = items[index] || {};
                    items[index][field] =
                        field === "id" || field === "quantity"
                            ? Number(value)
                            : value;
                    hasAdditionalItems = true;
                }

                for (const [key, value] of formData.entries()) {
                    const match =
                        key.match(/^items\[(\d+)\]\[properties\]\[(.+)\]$/) ||
                        key.match(/^items\[(\d+)\]properties\[(.+)\]$/);

                    if (!match || value === "") continue;

                    const index = Number(match[1]);
                    const property = match[2];
                    items[index] = items[index] || {};
                    items[index].properties = items[index].properties || {};
                    items[index].properties[property] = value;
                    hasAdditionalItems = true;
                }

                if (!hasAdditionalItems) return formData;

                const body = {
                    items: items
                        .filter((item) => item?.id)
                        .map((item) => ({
                            quantity: 1,
                            ...item,
                        })),
                };

                const attributes = this.getNestedFormValues(
                    formData,
                    /^attributes\[(.+)\]$/,
                );
                if (Object.keys(attributes).length) {
                    body.attributes = attributes;
                }

                if (formData.get("sections")) {
                    body.sections = formData
                        .get("sections")
                        .split(",")
                        .filter(Boolean);
                }

                if (formData.get("sections_url")) {
                    body.sections_url = formData.get("sections_url");
                }

                return body;
            }

            getNestedFormValues(formData, pattern) {
                const values = {};

                for (const [key, value] of formData.entries()) {
                    const match = key.match(pattern);
                    if (!match || value === "") continue;

                    values[match[1]] = value;
                }

                return values;
            }

            async applyAutomaticDiscount() {
                const encodedDiscount = this.form?.dataset?.discount;
                if (!encodedDiscount) return null;

                let discount;
                try {
                    discount = atob(encodedDiscount);
                } catch (error) {
                    throw new Error("Automatic discount code is not valid base64.");
                }

                const body = {
                    discount,
                };

                if (
                    this.cart &&
                    typeof this.cart.getSectionsToRender === "function"
                ) {
                    body.sections = this.cart
                        .getSectionsToRender()
                        .map((section) => section.id);
                    body.sections_url = window.location.pathname;
                }
                console.log("before discount fetch");
                const response = await fetch(`${routes.cart_update_url}.js`, {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json",
                    },
                    body: JSON.stringify(body),
                });

                if (!response.ok) throw new Error("Discount update failed");

                return response.json();
            }

            async getUpdatedCartState() {
                if (!this.cart) return null;

                const sectionIds = this.cart
                    .getSectionsToRender()
                    .map((section) => section.id);
                const url = new URL(
                    window.location.pathname,
                    window.location.origin,
                );
                url.searchParams.set("sections", sectionIds.join(","));
                url.searchParams.set("sections_url", window.location.pathname);

                const response = await fetch(url.toString(), {
                    cache: "no-store",
                });
                if (!response.ok)
                    throw new Error("Cart sections update failed");

                return {
                    sections: await response.json(),
                };
            }

            handleErrorMessage(errorMessage = false) {
                if (this.hideErrors) return;

                this.errorMessageWrapper =
                    this.errorMessageWrapper ||
                    this.querySelector(
                        ".subscription-form__error-message-wrapper",
                    );
                if (!this.errorMessageWrapper) return;
                this.errorMessage =
                    this.errorMessage ||
                    this.errorMessageWrapper.querySelector(
                        ".subscription-form__error-message",
                    );

                this.errorMessageWrapper.toggleAttribute(
                    "hidden",
                    !errorMessage,
                );

                if (errorMessage) {
                    this.errorMessage.textContent = errorMessage;
                }
            }
        },
    );
}
