<script lang="ts">
    import { tick, type Snippet } from 'svelte';

    /*
     * A menu button for the editor toolbar (style guide → Editor toolbar).
     * daisyUI dropdowns open on CSS focus and have no aria-expanded or Escape
     * handling, so this keeps its own state. The trigger takes part in the
     * toolbar's roving tabindex through `data-toolbar-item`. `children` renders
     * the `<li role="none"><button role="menuitem">` rows and gets `close`.
     * With `popup="dialog"` the popup is a small non-modal dialog instead (the
     * table size picker): its content handles its own keys, Tab moves inside it,
     * and focus starts on the element marked `data-autofocus`.
     */
    let {
        itemId,
        label,
        title = label,
        tabindex,
        align = 'start',
        popup = 'menu',
        class: className = '',
        buttonClass = '',
        trigger,
        children
    }: {
        /** Roving-tabindex id, shared with the toolbar's other buttons. */
        itemId: string;
        label: string;
        title?: string;
        tabindex: number;
        align?: 'start' | 'end';
        /** `menu` (menu items, arrow keys move between them) or `dialog` (free content). */
        popup?: 'menu' | 'dialog';
        /** Classes for the wrapper. */
        class?: string;
        /** Extra classes for the menu button, after `btn btn-ghost btn-sm`. */
        buttonClass?: string;
        trigger: Snippet;
        children: Snippet<[close: () => void]>;
    } = $props();

    const menuId = $props.id();
    let open = $state(false);
    let root = $state<HTMLElement>();
    let button = $state<HTMLButtonElement>();
    let menu = $state<HTMLElement>();

    function items(): HTMLElement[] {
        return menu ? [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
    }

    async function show(focus: 'first' | 'last' = 'first') {
        open = true;
        await tick();
        if (popup === 'dialog') {
            (menu?.querySelector<HTMLElement>('[data-autofocus]') ?? menu?.querySelector<HTMLElement>('button'))?.focus();
            return;
        }
        const list = items();
        (focus === 'first' ? list[0] : list[list.length - 1])?.focus();
    }

    /** Closes the menu; `returnFocus` puts focus back on the menu button (Escape). */
    function close(returnFocus = false) {
        open = false;
        if (returnFocus) button?.focus();
    }

    function onButtonKeydown(e: KeyboardEvent) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            show(e.key === 'ArrowDown' ? 'first' : 'last');
        }
    }

    function onMenuKeydown(e: KeyboardEvent) {
        if (popup === 'dialog') {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                close(true);
            } else if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
                // The content handles these; keep the toolbar's roving focus still.
                e.stopPropagation();
            }
            return;
        }
        const list = items();
        const i = list.indexOf(document.activeElement as HTMLElement);
        let next: number | null = null;
        switch (e.key) {
            case 'ArrowDown':
                next = (i + 1) % list.length;
                break;
            case 'ArrowUp':
                next = (i - 1 + list.length) % list.length;
                break;
            case 'Home':
                next = 0;
                break;
            case 'End':
                next = list.length - 1;
                break;
            case 'Escape':
                e.preventDefault();
                e.stopPropagation();
                close(true);
                return;
            case 'Tab':
                close();
                return;
            case 'ArrowLeft':
            case 'ArrowRight':
                // Keep the toolbar's roving focus from moving while the menu is open.
                e.preventDefault();
                e.stopPropagation();
                return;
            default:
                return;
        }
        e.preventDefault();
        e.stopPropagation();
        list[next]?.focus();
    }

    function onFocusOut(e: FocusEvent) {
        if (open && !root?.contains(e.relatedTarget as Node | null)) close();
    }

    function onWindowPointerDown(e: PointerEvent) {
        if (open && !root?.contains(e.target as Node)) close();
    }
</script>

<svelte:window onpointerdown={onWindowPointerDown} />

<div class="relative {className}" bind:this={root} onfocusout={onFocusOut}>
    <button
        bind:this={button}
        type="button"
        class="btn btn-ghost btn-sm {buttonClass}"
        aria-haspopup={popup}
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={label}
        {title}
        {tabindex}
        data-toolbar-item={itemId}
        onclick={() => (open ? close() : show())}
        onkeydown={onButtonKeydown}
    >
        {@render trigger()}
    </button>
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions (menu keyboard handling, WAI-ARIA menu pattern) -->
    <svelte:element
        this={popup === 'menu' ? 'ul' : 'div'}
        bind:this={menu}
        id={menuId}
        role={popup}
        aria-label={label}
        hidden={!open}
        class="{popup === 'menu' ? 'menu' : ''} absolute top-full z-20 mt-1 w-max min-w-48 rounded-box border border-base-300 bg-base-100 p-2 shadow-overlay {align === 'end' ? 'right-0' : 'left-0'} {open ? '' : 'hidden'}"
        onkeydown={onMenuKeydown}
    >
        {@render children(close)}
    </svelte:element>
</div>
