class CartRemoveButton extends HTMLElement {
    constructor() {
        super();

        this.addEventListener("click", (event) => {
            event.preventDefault();
            const cartItems =
                this.closest("cart-items") || this.closest("cart-drawer-items");
            const line_properties =
                this.parentElement.parentElement.querySelector(
                    "[data-attributes]",
                );
            if (line_properties) {
                const properties = line_properties.dataset.attributes;
                if (properties.indexOf("__gift_id") !== -1) {
                    localStorage.setItem("stop_gift_id", true);
                }
            }
            if ("trigger" in this.dataset && "removes" in this.dataset) {
                const updates = {};
                const triggerKey = this.dataset.trigger;
                const triggerLine = this.dataset.index;

                updates[triggerKey] = 0;
                for (let remove of this.dataset.removes.split(",")) {
                    if (!remove) continue;
                    updates[remove] = 0;
                }

                cartItems.updateQuantity(triggerLine, 0, undefined, updates);
            } else {
                cartItems.updateQuantity(this.dataset.index, 0);
            }
        });
    }
}

customElements.define("cart-remove-button", CartRemoveButton);

class CartItems extends HTMLElement {
    constructor() {
        super();
        this.cartUpdateUnsubscriber = undefined;
        this.lineItemStatusElement =
            document.getElementById("shopping-cart-line-item-status") ||
            document.getElementById("CartDrawer-LineItemStatus");
        this.gift_items = "";

        const debouncedOnChange = debounce((event) => {
            this.onChange(event);
        }, ON_CHANGE_DEBOUNCE_TIMER);

        this.addEventListener("change", debouncedOnChange.bind(this));

        // Recharge JS
        if (window.ReCharge)
            try {
                if (
                    document.attachEvent
                        ? document.readyState === "complete"
                        : document.readyState !== "loading"
                ) {
                    this.reChargeCartJS();
                } else {
                    document.addEventListener(
                        "DOMContentLoaded",
                        this.reChargeCartJS.bind(this),
                    );
                }
            } catch (error) {
                console.debug(error);
                this.restoreCheckoutButton();
            }
    }

    async connectedCallback() {
        this.cartUpdateUnsubscriber = subscribe(
            PUB_SUB_EVENTS.cartUpdate,
            (event) => {
                if (event.source === "cart-items") {
                    return;
                }
                this.onCartUpdate();
            },
        );
        await this.updateGifts();

        this.applyDiscountUnsubscriber = subscribe(
            PUB_SUB_EVENTS.applyDiscount,
            (event) => {
                this.onDiscountApply(event);
            },
        );
    }

    disconnectedCallback() {
        if (this.cartUpdateUnsubscriber) {
            this.cartUpdateUnsubscriber();
        }
        if (this.applyDiscountUnsubscriber) {
            this.applyDiscountUnsubscriber();
        }
    }

    onChange(event) {
        const linkedGiftUpdates = this.getLinkedGiftRemovalUpdates(
            event.target,
        );

        this.updateQuantity(
            event.target.dataset.index,
            event.target.value,
            document.activeElement.getAttribute("name"),
            linkedGiftUpdates,
        );
    }

    getLinkedGiftRemovalUpdates(input) {
        if (this.tagName.toLowerCase() !== "cart-drawer-items") return;

        const currentValue = input.getAttribute("value");
        const nextValue = input.value;

        if (currentValue === null || nextValue.trim() === "") return;

        const currentQuantity = Number(currentValue);
        const nextQuantity = Number(nextValue);

        if (
            Number.isNaN(currentQuantity) ||
            Number.isNaN(nextQuantity) ||
            nextQuantity >= currentQuantity
        ) {
            return;
        }

        const removeButton = input
            .closest(".cart-item")
            ?.querySelector("cart-remove-button[data-trigger][data-removes]");
        if (!removeButton) return;

        const updates = {};
        const quantityReduction = currentQuantity - nextQuantity;
        const giftsToRemove = removeButton.dataset.removes
            .split(",")
            .filter(Boolean)
            .slice(0, quantityReduction);

        updates[removeButton.dataset.trigger] = nextQuantity;

        giftsToRemove.forEach((remove) => {
            updates[remove] = 0;
        });

        if (giftsToRemove.length) {
            localStorage.setItem("stop_gift_id", true);
        }

        return updates;
    }

    async onCartUpdate(response) {
        if (response) {
            const html = new DOMParser().parseFromString(response, "text/html");
            const currentTag = this.tagName.toLowerCase();
            const sourceQty =
                html.querySelector(currentTag) ||
                html.querySelector("cart-items") ||
                html.querySelector("cart-drawer-items");
            if (!sourceQty) return;
            this.innerHTML = sourceQty.innerHTML;
            this.onCartUpdateReScripts(html);
            if (window.ReCharge) this.reChargeCartJS();
            this.updateAnnouncementBar();
            await this.updateGifts();
        } else {
            fetch(`${routes.cart_url}`)
                .then((response) => response.text())
                .then(async (responseText) => {
                    const html = new DOMParser().parseFromString(
                        responseText,
                        "text/html",
                    );
                    const currentTag = this.tagName.toLowerCase();
                    const sourceQty =
                        html.querySelector(currentTag) ||
                        (currentTag === "cart-items"
                            ? html.querySelector("cart-items")
                            : html.querySelector("cart-drawer-items"));
                    if (!sourceQty) return;
                    this.innerHTML = sourceQty.innerHTML;
                    this.onCartUpdateReScripts(html);
                    if (window.ReCharge) this.reChargeCartJS();
                    this.updateAnnouncementBar();
                    await this.updateGifts();
                })
                .catch((e) => {
                    console.debug(e);
                });
        }
    }

    async updateGifts() {
        const stop_gifts = localStorage.getItem("stop_gift_id");
        if (stop_gifts) {
            localStorage.removeItem("stop_gift_id");
            return;
        }

        const giftsJSON = this.querySelector("#gifts");
        if (!giftsJSON) return;

        let body;
        try {
            body = JSON.parse(
                giftsJSON.textContent
                    .replace(/\s+/g, "")
                    .replace(/,\s*([}\]])/g, "$1"),
            );
        } catch (error) {
            console.error("Unable to parse automatic gift items.", error);
            return;
        }

        if (!Array.isArray(body) || body.length === 0) {
            this.gift_items = "";
            return;
        }

        const giftItemsSignature = JSON.stringify(body);
        if (
            giftItemsSignature === this.gift_items ||
            giftItemsSignature === CartItems.pendingGiftItems
        ) {
            return;
        }

        this.gift_items = giftItemsSignature;
        CartItems.pendingGiftItems = giftItemsSignature;

        const cartDrawer = this.closest("cart-drawer");
        const sectionRequests = cartDrawer
            ? cartDrawer.getSectionsToRender().map((section) => section.id)
            : this.getSectionsToRender()
                  .map((section) => section.section)
                  .filter(Boolean);

        try {
            const response = await fetch(routes.cart_add_url, {
                ...fetchConfig("javascript"),
                body: JSON.stringify({
                    items: body,
                    sections: sectionRequests,
                    sections_url: window.location.pathname,
                }),
            });
            const parsedState = await response.json();

            if (!response.ok || parsedState.status) {
                throw new Error(
                    parsedState.description ||
                        parsedState.message ||
                        window.cartStrings.error,
                );
            }

            if (cartDrawer && parsedState.sections) {
                cartDrawer.renderContents(parsedState);
            } else {
                const primarySection = this.getSectionsToRender()[0];
                const sectionMarkup =
                    primarySection && parsedState.sections
                        ? parsedState.sections[primarySection.section]
                        : null;
                await this.onCartUpdate(sectionMarkup);
            }
        } catch (error) {
            this.gift_items = "";
            console.error("Unable to add automatic gift items.", error);
        } finally {
            if (CartItems.pendingGiftItems === giftItemsSignature) {
                CartItems.pendingGiftItems = "";
            }
        }
    }

    onCartUpdateReScripts(html) {
        if (!html) html = document.querySelector("cart-items");
        const rescripts = html.querySelectorAll(
            'script[data-reason$="-scripts"]',
        );
        if (rescripts.length) {
            const funtional_rescripts = html.querySelectorAll(
                'script[data-reason^="functional"]',
            );
            funtional_rescripts.forEach((script) => {
                const new_script = document.createElement("script");
                new_script.innerHTML = script.innerHTML;
                this.appendChild(new_script);
            });
            const product_rescripts = html.querySelectorAll(
                'script[data-reason^="product"]',
            );
            if (product_rescripts.length) {
                product_rescripts.forEach((script) => {
                    const new_script = document.createElement("script");
                    new_script.innerHTML = script.innerHTML;
                    this.appendChild(new_script);
                });
            } else {
                this.implicitUpdateRefresh();
            }
        }
    }

    getSectionsToRender() {
        const sections = [];

        const mainCartItems = document.getElementById("main-cart-items");
        const drawerCartItems = document.getElementById("CartDrawer-CartItems");
        const primaryCartSection = mainCartItems || drawerCartItems;

        if (primaryCartSection && primaryCartSection.dataset.id) {
            sections.push({
                id: primaryCartSection.id,
                section: primaryCartSection.dataset.id,
                selector: ".js-contents",
            });
        }

        if (document.getElementById("cart-icon-bubble")) {
            sections.push({
                id: "cart-icon-bubble",
                section: "cart-icon-bubble",
                selector: ".shopify-section",
            });
        }

        if (document.getElementById("cart-live-region-text")) {
            sections.push({
                id: "cart-live-region-text",
                section: "cart-live-region-text",
                selector: ".shopify-section",
            });
        }

        if (document.getElementById("cart-totals")) {
            sections.push({
                id: "cart-totals",
                section: "cart-totals",
                selector: ".shopify-section",
            });
        }

        const cartDiscountInput = document.getElementById(
            "cart-discount-input",
        );
        if (cartDiscountInput && cartDiscountInput.dataset.id) {
            sections.push({
                id: "cart-discount-input",
                section: cartDiscountInput.dataset.id,
                selector: "#cart-discount-input",
            });
        }

        return [...sections, ...this.getAdditionalSectionsToRender()];
    }

    getAdditionalSectionsToRender() {
        return Array.from(document.querySelectorAll(".updatable-section")).map(
            (section) => {
                return {
                    id: section.id,
                    section: section.id.replace("shopify-section-", ""),
                    selector: "section",
                };
            },
        );
    }
    onDiscountApply(event) {
        const body = JSON.stringify({
            sections: this.getSectionsToRender().map(
                (section) => section.section,
            ),
            sections_url: window.location.pathname,
        });

        fetch(routes.cart_update_url, { ...fetchConfig(), ...{ body } })
            .then((response) => response.text())
            .then((state) => {
                const parsedState = JSON.parse(state);
                const primarySectionToRender = this.getSectionsToRender()[0];
                const section =
                    parsedState.sections[primarySectionToRender.section];
                if (parsedState.errors) {
                    return;
                }
                this.onCartUpdate(section);

                const cartProgress = document.querySelector("cart-progress");
                if (cartProgress)
                    this.updateProgressBar(
                        this.getSection(section, "cart-progress"),
                    );

                this.parentElement.classList.toggle(
                    "is-empty",
                    parsedState.item_count === 0,
                );
                const emptyCart = document.querySelector(".main-empty-cart");
                if (emptyCart)
                    emptyCart.classList.toggle(
                        "is-empty",
                        parsedState.item_count !== 0,
                    );
                const cartDrawerWrapper = document.querySelector("cart-drawer");
                if (cartDrawerWrapper)
                    cartDrawerWrapper.classList.toggle(
                        "is-empty",
                        parsedState.item_count === 0,
                    );

                this.getSectionsToRender().forEach((sectionMeta) => {
                    const sectionElement = document.getElementById(
                        sectionMeta.id,
                    );
                    const sectionMarkup =
                        parsedState.sections[sectionMeta.section];
                    if (!sectionElement || !sectionMarkup) return;

                    const elementToReplace =
                        sectionElement.querySelector(sectionMeta.selector) ||
                        sectionElement;

                    this.replaceSectionHTML(
                        elementToReplace,
                        sectionMarkup,
                        sectionMeta.selector,
                        sectionMeta.preserveScripts,
                    );

                    if (!window.design_mode)
                        elementToReplace
                            .querySelectorAll("slick-component")
                            .forEach((component) => {
                                component.initSlider();
                            });
                });

                if (section) {
                    this.onCartUpdateReScripts(
                        new DOMParser().parseFromString(section, "text/html"),
                    );
                }
                if (window.ReCharge) this.reChargeCartJS();

                this.updateAnnouncementBar();

                publish(PUB_SUB_EVENTS.cartUpdate, { source: "cart-items" });
            })
            .catch((error) => {
                console.error(error);
                this.querySelectorAll(".loading-overlay").forEach((overlay) =>
                    overlay.classList.add("hidden"),
                );
                const errors =
                    document.getElementById("cart-errors") ||
                    document.getElementById("CartDrawer-CartErrors");
                errors.textContent = window.cartStrings.error;
            });
    }
    updateQuantity(line, quantity, name, updates) {
        this.enableLoading(line);

        const bodyPartial = {};
        if (updates) {
            bodyPartial["updates"] = updates;
        } else {
            bodyPartial["line"] = line;
            bodyPartial["quantity"] = quantity;
        }

        const body = JSON.stringify({
            ...bodyPartial,
            sections: this.getSectionsToRender().map(
                (section) => section.section,
            ),
            sections_url: window.location.pathname,
        });

        fetch(`${updates ? routes.cart_update_url : routes.cart_change_url}`, {
            ...fetchConfig(),
            ...{ body },
        })
            .then((response) => response.text())
            .then((state) => {
                const parsedState = JSON.parse(state);
                const quantityElement =
                    document.getElementById(`Quantity-${line}`) ||
                    document.getElementById(`Drawer-quantity-${line}`);
                const items = document.querySelectorAll(".cart-item");
                const primarySectionToRender = this.getSectionsToRender()[0];
                const section = primarySectionToRender
                    ? parsedState.sections[primarySectionToRender.section]
                    : null;

                if (parsedState.errors) {
                    if (quantityElement) {
                        quantityElement.value =
                            quantityElement.getAttribute("value");
                    }
                    this.updateLiveRegions(line, parsedState.errors);
                    return;
                }

                this.onCartUpdate(section);

                const cartProgress = document.querySelector("cart-progress");
                if (cartProgress)
                    this.updateProgressBar(
                        this.getSection(section, "cart-progress"),
                    );

                this.parentElement.classList.toggle(
                    "is-empty",
                    parsedState.item_count === 0,
                );
                const emptyCart = document.querySelector(".main-empty-cart");
                if (emptyCart)
                    emptyCart.classList.toggle(
                        "is-empty",
                        parsedState.item_count !== 0,
                    );
                const cartDrawerWrapper = document.querySelector("cart-drawer");
                if (cartDrawerWrapper)
                    cartDrawerWrapper.classList.toggle(
                        "is-empty",
                        parsedState.item_count === 0,
                    );

                this.getSectionsToRender().forEach((sectionMeta) => {
                    const sectionElement = document.getElementById(
                        sectionMeta.id,
                    );
                    const sectionMarkup =
                        parsedState.sections[sectionMeta.section];
                    if (!sectionElement || !sectionMarkup) return;

                    const elementToReplace =
                        sectionElement.querySelector(sectionMeta.selector) ||
                        sectionElement;

                    this.replaceSectionHTML(
                        elementToReplace,
                        sectionMarkup,
                        sectionMeta.selector,
                        sectionMeta.preserveScripts,
                    );

                    if (!window.design_mode)
                        elementToReplace
                            .querySelectorAll("slick-component")
                            .forEach((component) => {
                                component.initSlider();
                            });
                });

                if (section) {
                    this.onCartUpdateReScripts(
                        new DOMParser().parseFromString(section, "text/html"),
                    );
                }

                const updatedValue = parsedState.items[line - 1]
                    ? parsedState.items[line - 1].quantity
                    : undefined;
                let message = "";
                if (
                    quantityElement &&
                    items.length === parsedState.items.length &&
                    updatedValue !== parseInt(quantityElement.value)
                ) {
                    if (typeof updatedValue === "undefined") {
                        message = window.cartStrings.error;
                    } else {
                        message = window.cartStrings.quantityError.replace(
                            "[quantity]",
                            updatedValue,
                        );
                    }
                }

                this.updateLiveRegions(line, message);
                if (window.ReCharge) this.reChargeCartJS();

                this.updateAnnouncementBar();

                const lineItem =
                    document.getElementById(`CartItem-${line}`) ||
                    document.getElementById(`CartDrawer-Item-${line}`);
                if (lineItem && lineItem.querySelector(`[name="${name}"]`)) {
                    cartDrawerWrapper
                        ? trapFocus(
                              cartDrawerWrapper,
                              lineItem.querySelector(`[name="${name}"]`),
                          )
                        : lineItem.querySelector(`[name="${name}"]`).focus();
                } else if (parsedState.item_count === 0 && cartDrawerWrapper) {
                    trapFocus(
                        cartDrawerWrapper.querySelector(".drawer__inner-empty"),
                        cartDrawerWrapper.querySelector("a"),
                    );
                } else if (
                    document.querySelector(".cart-item") &&
                    cartDrawerWrapper
                ) {
                    trapFocus(
                        cartDrawerWrapper,
                        document.querySelector(".cart-item__name"),
                    );
                }
                publish(PUB_SUB_EVENTS.cartUpdate, { source: "cart-items" });
            })
            .catch((error) => {
                console.error(error);
                this.querySelectorAll(".loading-overlay").forEach((overlay) =>
                    overlay.classList.add("hidden"),
                );
                const errors =
                    document.getElementById("cart-errors") ||
                    document.getElementById("CartDrawer-CartErrors");
                if (errors) errors.textContent = window.cartStrings.error;
            })
            .finally(() => {
                this.disableLoading(line);
            });
    }

    implicitUpdateRefresh() {
        fetch(`${routes.cart_url}.js`)
            .then((response) => response.json())
            .then((state) => {
                this.classList.toggle("is-empty", state.item_count === 0);
                const cartDrawerWrapper = document.querySelector("cart-drawer");
                if (cartDrawerWrapper)
                    cartDrawerWrapper.classList.toggle(
                        "is-empty",
                        state.item_count === 0,
                    );
            })
            .catch((error) => {
                console.error(error);
            });
    }

    updateLiveRegions(line, message) {
        const lineItemError =
            document.getElementById(`Line-item-error-${line}`) ||
            document.getElementById(`CartDrawer-LineItemError-${line}`);
        if (lineItemError)
            lineItemError.querySelector(".cart-item__error-text").innerHTML =
                message;

        this.lineItemStatusElement.setAttribute("aria-hidden", true);

        const cartStatus =
            document.getElementById("cart-live-region-text") ||
            document.getElementById("CartDrawer-LiveRegionText");
        cartStatus.setAttribute("aria-hidden", false);

        setTimeout(() => {
            cartStatus.setAttribute("aria-hidden", true);
        }, 1000);
    }

    updateProgressBar(section) {
        const targetSection = document.querySelector("cart-progress");
        if (!targetSection || !section) return;

        const targetMessage = targetSection.querySelector(
            ".cart-progress-message",
        );
        const sourceMessage = section.querySelector(".cart-progress-message");
        if (targetMessage && sourceMessage) {
            targetMessage.innerHTML = sourceMessage.innerHTML;
        }

        const targetProgress = targetSection.querySelector(".progress");
        const sourceProgress = section.querySelector(".progress");
        if (!targetProgress || !sourceProgress) return;

        targetProgress.setAttribute(
            "data-free-shipping-percent",
            sourceProgress.dataset.freeShippingPercent,
        );
        targetSection.dispatchEvent(
            new CustomEvent("cart-prgressed", {
                detail: {
                    progress: sourceProgress.dataset.freeShippingPercent,
                },
            }),
        );
    }

    updateAnnouncementBar() {
        const announcementBar = document.querySelector("announcement-bar");
        if (announcementBar) announcementBar.cartCustomizer();
    }

    getSectionInnerHTML(html, selector) {
        return new DOMParser()
            .parseFromString(html, "text/html")
            .querySelector(selector).innerHTML;
    }

    getSection(html, selector) {
        return new DOMParser()
            .parseFromString(html, "text/html")
            .querySelector(selector);
    }

    replaceSectionHTML(
        elementToReplace,
        html,
        selector,
        preserveScripts = false,
    ) {
        const parsed = new DOMParser().parseFromString(html, "text/html");
        const source = parsed.querySelector(selector);
        if (!source) return;

        elementToReplace.innerHTML = source.innerHTML;

        if (preserveScripts) {
            source.querySelectorAll("script").forEach((script) => {
                const newScript = document.createElement("script");

                Array.from(script.attributes).forEach((attribute) => {
                    newScript.setAttribute(attribute.name, attribute.value);
                });

                newScript.textContent = script.textContent;
                elementToReplace.appendChild(newScript);
            });
        }
    }

    enableLoading(line) {
        const mainCartItems =
            document.getElementById("main-cart-items") ||
            document.getElementById("CartDrawer-CartItems");
        if (mainCartItems) mainCartItems.classList.add("cart__items--disabled");

        const cartDrawerWrapper = this.closest("cart-drawer");
        this.loadingInCartDrawer = Boolean(cartDrawerWrapper);
        if (cartDrawerWrapper) {
            cartDrawerWrapper.classList.add("is-updating");
            document.activeElement.blur();
            this.lineItemStatusElement.setAttribute("aria-hidden", false);
            return;
        }

        const cartItemElements = this.querySelectorAll(
            `#CartItem-${line} .loading-overlay`,
        );
        const cartDrawerItemElements = this.querySelectorAll(
            `#CartDrawer-Item-${line} .loading-overlay`,
        );

        [...cartItemElements, ...cartDrawerItemElements].forEach((overlay) =>
            overlay.classList.remove("hidden"),
        );

        document.activeElement.blur();
        this.lineItemStatusElement.setAttribute("aria-hidden", false);
    }

    disableLoading(line) {
        const mainCartItems =
            document.getElementById("main-cart-items") ||
            document.getElementById("CartDrawer-CartItems");
        if (mainCartItems)
            mainCartItems.classList.remove("cart__items--disabled");

        const cartDrawerWrapper = this.closest("cart-drawer");
        if (this.loadingInCartDrawer) {
            (
                cartDrawerWrapper || document.querySelector("cart-drawer")
            )?.classList.remove("is-updating");
            this.loadingInCartDrawer = false;
            return;
        }

        const cartItemElements = this.querySelectorAll(
            `#CartItem-${line} .loading-overlay`,
        );
        const cartDrawerItemElements = this.querySelectorAll(
            `#CartDrawer-Item-${line} .loading-overlay`,
        );

        cartItemElements.forEach((overlay) => overlay.classList.add("hidden"));
        cartDrawerItemElements.forEach((overlay) =>
            overlay.classList.add("hidden"),
        );
    }

    // Recharge JS
    get_cart_token() {
        try {
            return [
                "cart_token=" +
                    (document.cookie.match("(^|; )cart=([^;]*)") || 0)[2],
            ];
        } catch (e) {
            return [];
        }
    }

    get_ga_linker() {
        try {
            return [ga.getAll()[0].get("linkerParam")];
        } catch (e) {
            return [];
        }
    }

    buildCustomerObject(email_address, address_object) {
        var data = {
            email: email_address,
        };
        try {
            return Object.assign(data, address_object);
        } catch (e) {
            return data;
        }
    }

    getCartJSON() {
        if (
            ReCharge &&
            ReCharge.cart_options &&
            !ReCharge.cart_options.cartjson
        )
            return {};
        return fetch("/cart.js")
            .then(function (response) {
                return response.json();
            })
            .then(function (json) {
                return { cart: JSON.stringify(json) };
            })
            .catch(function (error) {
                console.debug("Error retreiving cart: ", error);
                return { cart: JSON.stringify(ReCharge.cart) };
            });
    }

    restoreCheckoutButton() {
        var cart_buttons = document.querySelectorAll(
                'form[action^="/cart"] [type="submit"]',
            ),
            buttons_to_update = Array.prototype.slice.apply(cart_buttons);
        buttons_to_update.forEach(function (elem) {
            elem.style.visibility = "visible";
        });
    }

    updateProductUrls(items) {
        Object.keys(items).forEach(function (id) {
            var product = items[id],
                product_url = product["url"],
                product_handle = product["original_handle"],
                product_links = document.querySelectorAll(
                    'a[href*="' + product_url + '"]',
                );
            var links_to_update = Array.prototype.slice.apply(product_links);
            links_to_update.forEach(function (link) {
                link.setAttribute("href", "/products/" + product_handle);
            });
        });
    }

    buildCheckoutUrl(options) {
        var checkout_url =
                "https://" + options.checkout_domain + "/r/checkout?",
            url_params = ["myshopify_domain=" + options.permanent_domain];
        url_params = url_params
            .concat(this.get_cart_token())
            .concat(this.get_ga_linker());
        return checkout_url + url_params.join("&");
    }

    filterVisible(elems) {
        return elems.filter(function (elem) {
            return !!(
                elem.offsetWidth ||
                elem.offsetHeight ||
                elem.getClientRects().length
            );
        });
    }

    filterValues(elems) {
        return elems.filter(function (elem) {
            var is_active_checkbox =
                    elem.getAttribute("type") === "radio" && elem.checked,
                is_active_radio =
                    elem.getAttribute("type") === "checkbox" && elem.checked,
                is_input =
                    elem.getAttribute("type") !== "checkbox" &&
                    elem.getAttribute("type") !== "radio";
            return (
                !!elem.value &&
                (is_input || is_active_checkbox || is_active_radio)
            );
        });
    }

    getTermsAndConditions() {
        var condition_selectors = ["#terms", "#agree"],
            conditions = document.querySelectorAll(
                condition_selectors.join(","),
            ),
            conditions_to_update = Array.prototype.slice.apply(conditions),
            conditions_filtered = this.filterValues(conditions_to_update),
            condition_values = conditions_filtered.map(function (elem) {
                return elem.value;
            });
        if (!condition_values.length) {
            return {};
        }
        return {
            terms_and_conditions: condition_values.join(", "),
        };
    }

    getNotes() {
        var note_selectors = ['[name="note"]'],
            notes = document.querySelectorAll(note_selectors.join(",")),
            notes_to_update = Array.prototype.slice.apply(notes),
            notes_filtered = this.filterVisible(notes_to_update),
            note_values = notes_filtered.map(function (elem) {
                return elem.value;
            });
        var urlParams = new URLSearchParams(
                decodeURIComponent(window.location.search),
            ),
            noteFromUrl = urlParams.get("note");
        if (ReCharge.cart.note) {
            note_values.push(ReCharge.cart.note);
        }
        if (noteFromUrl) {
            note_values.push(noteFromUrl);
        }
        if (!note_values.length) return "";
        var uniqueNoteValues = note_values.filter(
            function (element, index, array) {
                return array.indexOf(element) === index;
            },
        );
        return { note: uniqueNoteValues.join(", ") };
    }

    getAttributes() {
        var attributeRegEx = /attributes\[(.*?)\]/,
            attributeNameRegex = /\[(.*?)\]/,
            attribute_selectors = ['[name*="attributes"]'],
            attributes = document.querySelectorAll(
                attribute_selectors.join(","),
            ),
            attributes_to_update = Array.prototype.slice.apply(attributes),
            attributes_filtered = this.filterValues(attributes_to_update);
        var attribute_data = {},
            utm_attributes = this.getUTMAttributes(),
            attributes_from_url = new URLSearchParams(
                decodeURIComponent(window.location.search),
            );
        for (let pair of attributes_from_url) {
            if (attributeRegEx.test(pair[0])) {
                var attributeName = pair[0].match(attributeNameRegex)[0];
                attributeName = attributeName.substring(
                    1,
                    attributeName.length - 1,
                );
                attribute_data[attributeName] = attributes_from_url.get(
                    pair[0],
                );
            }
        }
        attributes_filtered.forEach(function (attribute) {
            var name = attribute.getAttribute("name"),
                value = attribute.value;
            if (attributeRegEx.test(name)) {
                var extractedName = name.match(attributeNameRegex)[0];
                extractedName = extractedName.substring(
                    1,
                    extractedName.length - 1,
                );
                return (attribute_data[extractedName] = value);
            }
            return (attribute_data[name] = value);
        });
        if (utm_attributes) {
            Object.keys(utm_attributes).forEach(function (key) {
                attribute_data[key] = utm_attributes[key];
            });
        }
        if (!Object.keys(attribute_data).length) return {};
        return { attributes: Object.assign({}, attribute_data) };
    }

    getUTMAttributes() {
        var shopifyCookieRegEx = /^_shopify_sa_p/;
        var utmRegEx = /^utm_/;
        var timestampRegEx = /^_shopify_sa_t/;
        var utmParams = {};
        var shopifyCookie = "";
        var timestamp = "";
        document.cookie
            .split(";")
            .map(function (s) {
                return s.trim();
            })
            .forEach(function (s) {
                if (shopifyCookieRegEx.test(s)) {
                    shopifyCookie = s;
                }
                if (timestampRegEx.test(s)) {
                    timestamp = decodeURIComponent(s.split("=")[1]);
                }
                return;
            });
        var utmValuesFromCookie = shopifyCookie.split("=")[1];
        decodeURIComponent(utmValuesFromCookie)
            .split("&")
            .forEach(function (s) {
                var key = s.split("=")[0];
                var val = s.split("=")[1];
                if (utmRegEx.test(key)) {
                    return (utmParams[key] = val);
                }
                return;
            });
        if (!Object.keys(utmParams).length) {
            return undefined;
        }
        utmParams.utm_timestamp = timestamp;
        utmParams.utm_data_source = "shopify_cookie";
        return utmParams;
    }

    getCartData(cartDataJSON) {
        var cart_data = {},
            termsAndConditions = this.getTermsAndConditions(),
            notes = this.getNotes(),
            attributes = this.getAttributes(),
            cart_data = cartDataJSON,
            customer_data = this.buildCustomerObject(
                ReCharge.customer.email,
                ReCharge.customer.default_address,
            );

        [
            termsAndConditions,
            notes,
            attributes,
            cart_data,
            customer_data,
        ].forEach(function (obj) {
            Object.assign(cart_data, obj);
        });

        return cart_data;
    }

    buildInputs(form, obj) {
        Object.keys(obj).forEach(function (key) {
            var input = document.createElement("input");
            input.setAttribute("type", "hidden");
            input.setAttribute("name", key);
            input.setAttribute(
                "value",
                typeof obj[key] === "object"
                    ? JSON.stringify(obj[key])
                    : obj[key],
            );
            form.appendChild(input);
        });
    }

    getSubmitButtons() {
        var submit_selectors = [
                'form[action="/cart"] input[type="submit"]',
                '[name="checkout"]',
                '[href="/checkout"]',
                'form[action="/checkout"] input[type="submit"]',
                ".checkout_button",
            ],
            buttons = document.querySelectorAll(submit_selectors.join(",")),
            all_buttons = Array.prototype.slice.apply(buttons),
            submit_buttons = all_buttons.filter(function (elem) {
                return elem.name !== "update";
            });
        return submit_buttons;
    }

    getOptions() {
        var option_selectors = ['[name="updates[]"]'],
            options = document.querySelectorAll(option_selectors.join(",")),
            options_to_update = Array.prototype.slice.apply(options);
        return options_to_update;
    }

    buildForm(data, url) {
        var form = document.createElement("form");
        form.setAttribute("method", "post");
        form.setAttribute("action", url);
        form.setAttribute("id", "rc_form");
        form.style.display = "none";
        this.buildInputs(form, data);
        return form;
    }

    cartSubmit(cart_data) {
        var checkout_url = this.buildCheckoutUrl(ReCharge.cart_options);
        if (!cart_data) {
            window.location.href = checkout_url;
            return;
        }

        fetch(`${routes.cart_update_url}.js`, {
            ...fetchConfig(),
            body: JSON.stringify(cart_data),
        }).then((response) => {
            if (response.status === 200) {
                console.debug("done", response.responseText);
            } else if (response.status !== 200) {
                console.debug("fail", response.responseText);
            }
            var form = this.buildForm(cart_data, checkout_url);
            document.body.appendChild(form);
            form.submit();
        });
    }

    reChargeCartJS() {
        var submit_buttons = this.getSubmitButtons();
        submit_buttons.forEach((button) =>
            button.addEventListener(
                "click",
                this.reChargeCartJSEventHandler.bind(this),
            ),
        );
        this.updateProductUrls(ReCharge.subscriptions);
        this.restoreCheckoutButton();
    }

    reChargeCartJSEventHandler(event) {
        var disable_recharge = event.target.getAttribute(
            "data-disable-recharge",
        );
        if (
            ReCharge &&
            ReCharge.cart_options &&
            !ReCharge.cart_options.disable &&
            (!disable_recharge || disable_recharge !== "true")
        ) {
            event.preventDefault();
            this.getCartJSON()
                .then((cartDataJSON) => this.getCartData(cartDataJSON))
                .then((cart_data) => this.cartSubmit(cart_data));
        } else {
            console.debug("ReCharge was disabled intentionally.");
        }
    }
}

customElements.define("cart-items", CartItems);

if (!customElements.get("cart-note")) {
    customElements.define(
        "cart-note",
        class CartNote extends HTMLElement {
            constructor() {
                super();

                this.addEventListener(
                    "change",
                    debounce((event) => {
                        const body = JSON.stringify({
                            note: event.target.value,
                        });
                        fetch(`${routes.cart_update_url}`, {
                            ...fetchConfig(),
                            ...{ body },
                        });
                    }, ON_CHANGE_DEBOUNCE_TIMER),
                );
            }
        },
    );
}

if (!customElements.get("cart-progress")) {
    customElements.define(
        "cart-progress",
        class CartProgress extends HTMLElement {
            constructor() {
                super();

                this.addEventListener(
                    "cart-prgressed",
                    debounce((event) => {
                        this.querySelector(".progress-bar").style.width =
                            `${this.querySelector(".progress").dataset.freeShippingPercent}%`;
                    }, ON_CHANGE_DEBOUNCE_TIMER),
                );
            }
        },
    );
}
